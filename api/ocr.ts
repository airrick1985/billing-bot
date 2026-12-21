/**
 * OCR Proxy(Vercel Serverless Function)。
 * - AI Provider 的 API Key 只存在伺服器環境變數,前端不接觸。
 * - 驗證:請求需帶 Google OAuth access token,且 token 的 aud 必須是本系統的 Client ID
 *   (代表使用者通過了我們的 OAuth 同意畫面/測試使用者名單)。
 *
 * ⚠ 這個檔案刻意「零 import」:
 *   1. 不用 ai SDK — 它頂層會拉進 @ai-sdk/gateway → @vercel/oidc(CJS),
 *      被打包成 ESM 後 dynamic require 會在冷啟動崩潰。
 *   2. 不從 ../src 匯入 — 跨出 api/ 目錄的相對匯入在 Vercel 上會讓函式
 *      冷啟動失敗(FUNCTION_INVOCATION_FAILED,任何請求都回 500)。
 *   所以下方的 INVOICE_FIELDS / CLASSIFY_FIELDS 是 src/lib/ocrSchema.ts 的伺服器端副本。
 *   ★ 改欄位時兩邊都要改 ★ 前端(個人 Key 直連)仍以 ocrSchema.ts 的 zod
 *   定義為準,且會在 ocrProxy.ts 用它重新驗證本函式的回傳,欄位不同步會被擋下。
 *
 * 三種工作(body.task):
 *   extract(預設):一筆請款的所有照片 → 請款欄位,回傳 { invoice }
 *   classify:單張照片 → 單據種類與配對用的關鍵資訊,回傳 { meta }
 *   models:各家目前可用的模型清單(管理後台選模型用),回傳 { providers }
 *
 * Vercel 環境變數:
 *   GOOGLE_CLIENT_ID(或沿用 VITE_GOOGLE_CLIENT_ID)
 *   GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY / OPENROUTER_API_KEY(至少設一個)
 */

export const maxDuration = 60

type ApiRequest = {
  method?: string
  headers: Record<string, string | string[] | undefined>
  body?: unknown
}
type ApiResponse = {
  status: (code: number) => ApiResponse
  json: (body: unknown) => void
  setHeader: (name: string, value: string) => void
}

type ProviderId = 'google' | 'openai' | 'anthropic' | 'openrouter'
type ProxyFile = { mediaType: string; data: string }
type Task = 'extract' | 'classify'
type ProxyBody = {
  task: Task
  provider: ProviderId
  model: string
  specPrompt: string
  hint: string
  files: ProxyFile[]
}

const MAX_FILES = 20

/* ---------- 抽取欄位定義(對應 src/lib/ocrSchema.ts) ---------- */

type FieldSpec = {
  type: 'string' | 'integer'
  description: string
  enum?: string[]
}

const INVOICE_FIELDS: Record<string, FieldSpec> = {
  doc_type: {
    type: 'string',
    enum: ['invoice', 'referral_fee'],
    description:
      '單據類型:一般發票請款填 invoice;介紹費申請單(付給個人的介紹費,無發票)填 referral_fee',
  },
  invoice_date: {
    type: 'string',
    description:
      '發票開立日期,格式 YYYY/MM/DD,民國年轉西元;介紹費填申請單上的日期,若無則填簽約日期',
  },
  invoice_no: {
    type: 'string',
    description: '發票號碼,2 英文字母 + 8 數字,不含連字號;介紹費無發票,留空字串',
  },
  amount_with_tax: {
    type: 'integer',
    description: '發票總計(含稅),純整數,無千分位;介紹費填介紹費總額(未扣稅前)',
  },
  vendor_name: {
    type: 'string',
    description: '發票賣方公司名稱;介紹費填介紹人姓名(領款人)',
  },
  vendor_tax_id: {
    type: 'string',
    description: '賣方統編 8 碼;介紹費無統編,留空字串',
  },
  buyer_name: {
    type: 'string',
    description:
      '發票上「買受人/買方」欄實際印出或手寫的公司抬頭,照原字抄錄,不要補字、改字或推測;只看統一發票,不要取自報價單/請款單;電子發票證明聯通常只印買方統編而沒有抬頭,沒有或看不清楚就留空字串;介紹費留空字串',
  },
  buyer_tax_id: {
    type: 'string',
    description:
      '發票上「買受人/買方」的統一編號 8 碼數字,照實抄錄;不是賣方(發票專用章)的統編;只看統一發票,沒有填或看不清楚就留空字串,不要推測;介紹費留空字串',
  },
  vendor_contact: {
    type: 'string',
    description:
      '廠商聯絡人姓名(報價單/請款單上的聯絡人、業務或負責人);介紹費填介紹人姓名;無法辨識留空',
  },
  vendor_phone: {
    type: 'string',
    description:
      '廠商連絡電話(市話或手機,含區碼,數字與連字號);介紹費填介紹人連絡電話;無法辨識留空',
  },
  payee_id_number: {
    type: 'string',
    description: '介紹費申請單上介紹人的身分證字號(1 英文字母 + 9 數字);非介紹費留空字串',
  },
  billing_content: {
    type: 'string',
    description:
      '報價單或請款單的主要品項摘要,簡短。必須包含期間(例:租期 2026/03/01~2026/04/30、廣告檔期 3 個月)與數量(例:10 座、x2 檔);不要列出尺寸、體積、容量等規格參數。介紹費則寫「介紹費 - 棟別 + 客戶姓名」(例:介紹費 - A5-10F 客戶張郁杰)',
  },
  billing_category: {
    type: 'string',
    description:
      '請款項目分類(會計歸類用,2~5 字的短詞,例:租賃款、廣告款、數位媒體、定點、工程款、介紹費)。使用者訊息若列出「現有請款項目分類」,必須優先從中挑選語意最相符的一項並原字照抄;確實都不相符時才自行命名一個新的短分類。介紹費固定填「介紹費」',
  },
  quoted_amount: {
    type: 'integer',
    description:
      '報價單/請款單上「實際要付」的金額(純整數),若無則填 0;介紹費填 0。報價單常同時列出原價與優惠價(例:報價金額 120,000、優惠金額/優惠價/折扣後/議價後/實收 80,000):請以發票金額為準去對照,報價單上只要有任何一個金額與發票含稅金額相符,就填那個金額(此例填 80000),不要填原價。報價為未稅金額、加 5% 營業稅後與發票相符時,填含稅後的金額。以上兩種情況都不是金額不符',
  },
  withholding_tax: {
    type: 'integer',
    description: '介紹費:代扣所得稅(通常為 10%),純整數;非介紹費填 0',
  },
  nhi_premium: {
    type: 'integer',
    description: '介紹費:代扣二代健保補充保費(通常為 2.11%),純整數;非介紹費填 0',
  },
  net_amount: {
    type: 'integer',
    description: '介紹費:實領金額(總額 - 代扣所得稅 - 健保補充保費),純整數;非介紹費填 0',
  },
  notes: {
    type: 'string',
    description: '異常說明,無則留空字串',
  },
}

/** 單張照片分類用的欄位(對應 src/lib/ocrSchema.ts 的 photoMetaSchema) */
const CLASSIFY_FIELDS: Record<string, FieldSpec> = {
  doc_kind: {
    type: 'string',
    enum: ['invoice', 'quote', 'referral', 'other'],
    description:
      '單據種類。invoice:統一發票(三聯式、二聯式、電子發票證明聯、收銀機發票);quote:報價單、請款單、估價單、對帳單、簽收單、合約等廠商出具的請款佐證;referral:介紹費申請單(付給個人的介紹費,有介紹人、身分證字號、代扣稅額等欄位);other:以上皆非(施工照片、存摺封面、名片、無關圖片)。同一份檔案同時有發票與其他單據時填 invoice',
  },
  has_quote: {
    type: 'string',
    enum: ['yes', 'no'],
    description:
      '這份檔案是發票時,畫面裡是否「同時」拍到另一份報價單/請款單/估價單/對帳單(例如發票釘在請款單上、兩張並排拍)。發票本身的品項明細不算。有填 yes,其他情況一律填 no',
  },
  vendor_name: {
    type: 'string',
    description:
      '開立這份單據、向建案請款的廠商(賣方)完整名稱;介紹費申請單填介紹人(領款人)姓名。發票上的「買受人」是付款的建設公司,不是廠商,不要填。看不出來留空字串',
  },
  vendor_tax_id: {
    type: 'string',
    description: '該廠商(賣方)的統一編號 8 碼數字;看不到、或只看得到買受人統編時留空字串',
  },
  invoice_no: {
    type: 'string',
    description: '統一發票號碼(2 英文字母 + 8 數字,不含連字號);不是發票或看不到時留空字串',
  },
  amount: {
    type: 'integer',
    description:
      '這份單據「實際要付」的總金額(含稅),純整數、無千分位;看不出來填 0。報價單/請款單同時列出原價與優惠價(優惠金額、折扣後、議價後、實收)時,取優惠後的金額,不要取原價',
  },
  doc_date: {
    type: 'string',
    description: '單據日期,格式 YYYY/MM/DD,民國年轉西元;看不出來留空字串',
  },
}

type TaskSchema = {
  /** 結構化輸出 / 工具的名稱 */
  name: string
  toolDescription: string
  /** 標準 JSON Schema:OpenAI strict 模式與 Claude tool 用 */
  base: Record<string, unknown>
  /** Gemini 的 Schema 是 OpenAPI 子集:型別名稱大寫,且不吃 additionalProperties */
  gemini: Record<string, unknown>
}

function buildSchema(
  name: string,
  toolDescription: string,
  fields: Record<string, FieldSpec>,
): TaskSchema {
  const names = Object.keys(fields)
  const props = (upper: boolean) =>
    Object.fromEntries(
      Object.entries(fields).map(([field, spec]) => {
        const type = upper ? spec.type.toUpperCase() : spec.type
        return [
          field,
          spec.enum
            ? { type, enum: spec.enum, description: spec.description }
            : { type, description: spec.description },
        ]
      }),
    )
  return {
    name,
    toolDescription,
    base: {
      type: 'object',
      properties: props(false),
      required: names,
      additionalProperties: false,
    },
    gemini: { type: 'OBJECT', properties: props(true), required: names },
  }
}

const SCHEMAS: Record<Task, TaskSchema> = {
  extract: buildSchema('extract_invoice', '輸出從單據抽取到的請款欄位', INVOICE_FIELDS),
  classify: buildSchema('classify_document', '輸出單據種類與配對用的關鍵資訊', CLASSIFY_FIELDS),
}

/* ---------- 共用工具 ---------- */

function env(name: string): string {
  return (process.env[name] ?? '').trim()
}

function isPdf(mediaType: string): boolean {
  return mediaType === 'application/pdf'
}

function requireKey(name: string): string {
  const key = env(name)
  if (!key) throw new Error(`伺服器未設定 ${name}`)
  return key
}

/** 取出回應中的錯誤訊息,盡量帶出 provider 的原文以便排查 */
async function readError(res: Response, provider: string): Promise<never> {
  const text = await res.text().catch(() => '')
  let detail = text.slice(0, 300)
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string }
    const msg = typeof j.error === 'string' ? j.error : j.error?.message
    if (msg) detail = msg
  } catch {
    // 非 JSON 就用原始片段
  }
  throw new Error(`${provider} 回應 ${res.status}:${detail || '(無內容)'}`)
}

function parseJsonOutput(raw: string, provider: string): unknown {
  const text = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/, '')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${provider} 沒有回傳合法 JSON:${text.slice(0, 200)}`)
  }
}

/* ---------- 各 provider 的呼叫 ---------- */

async function callGoogle(body: ProxyBody): Promise<unknown> {
  const apiKey = requireKey('GEMINI_API_KEY')
  const parts: unknown[] = [{ text: `${body.hint}。請依系統規範抽取 JSON。` }]
  for (const f of body.files) {
    parts.push({ inlineData: { mimeType: f.mediaType, data: f.data } })
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(body.model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: body.specPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: SCHEMAS[body.task].gemini,
        },
      }),
    },
  )
  if (!res.ok) await readError(res, 'Gemini')

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>
    promptFeedback?: { blockReason?: string }
  }
  const blocked = data.promptFeedback?.blockReason
  if (blocked) throw new Error(`Gemini 拒絕處理此請求(${blocked})`)
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  if (!text) {
    throw new Error(
      `Gemini 沒有回傳內容(finishReason: ${data.candidates?.[0]?.finishReason ?? '未知'})`,
    )
  }
  return parseJsonOutput(text, 'Gemini')
}

/** OpenAI 與 OpenRouter 共用 Chat Completions 介面 */
async function callOpenAiCompatible(
  body: ProxyBody,
  provider: 'openai' | 'openrouter',
): Promise<unknown> {
  const isOpenAi = provider === 'openai'
  const apiKey = requireKey(isOpenAi ? 'OPENAI_API_KEY' : 'OPENROUTER_API_KEY')
  const baseUrl = isOpenAi ? 'https://api.openai.com/v1' : 'https://openrouter.ai/api/v1'
  const label = isOpenAi ? 'OpenAI' : 'OpenRouter'

  const content: unknown[] = [{ type: 'text', text: `${body.hint}。請依系統規範抽取 JSON。` }]
  for (const [i, f] of body.files.entries()) {
    const dataUrl = `data:${f.mediaType};base64,${f.data}`
    if (isPdf(f.mediaType)) {
      content.push({ type: 'file', file: { filename: `doc-${i + 1}.pdf`, file_data: dataUrl } })
    } else {
      content.push({ type: 'image_url', image_url: { url: dataUrl } })
    }
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: body.model,
      messages: [
        { role: 'system', content: body.specPrompt },
        { role: 'user', content },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: SCHEMAS[body.task].name,
          strict: true,
          schema: SCHEMAS[body.task].base,
        },
      },
    }),
  })
  if (!res.ok) await readError(res, label)

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
    error?: { message?: string }
  }
  if (data.error?.message) throw new Error(`${label}:${data.error.message}`)
  const text = data.choices?.[0]?.message?.content ?? ''
  if (!text) throw new Error(`${label} 沒有回傳內容`)
  return parseJsonOutput(text, label)
}

async function callAnthropic(body: ProxyBody): Promise<unknown> {
  const apiKey = requireKey('ANTHROPIC_API_KEY')
  const content: unknown[] = [{ type: 'text', text: `${body.hint}。請依系統規範抽取 JSON。` }]
  for (const f of body.files) {
    if (isPdf(f.mediaType)) {
      content.push({
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: f.data },
      })
    } else {
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: f.mediaType, data: f.data },
      })
    }
  }

  // Claude 以工具呼叫取得結構化輸出:強制使用指定工具,回傳即為 schema 物件
  const schema = SCHEMAS[body.task]
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: body.model,
      max_tokens: 4096,
      system: body.specPrompt,
      tools: [
        {
          name: schema.name,
          description: schema.toolDescription,
          input_schema: schema.base,
        },
      ],
      tool_choice: { type: 'tool', name: schema.name },
      messages: [{ role: 'user', content }],
    }),
  })
  if (!res.ok) await readError(res, 'Claude')

  const data = (await res.json()) as {
    content?: Array<{ type?: string; input?: unknown }>
  }
  const toolUse = data.content?.find((c) => c.type === 'tool_use')
  if (!toolUse?.input) throw new Error('Claude 沒有回傳結構化結果')
  return toolUse.input
}

function runProvider(body: ProxyBody): Promise<unknown> {
  switch (body.provider) {
    case 'google':
      return callGoogle(body)
    case 'openai':
      return callOpenAiCompatible(body, 'openai')
    case 'openrouter':
      return callOpenAiCompatible(body, 'openrouter')
    case 'anthropic':
      return callAnthropic(body)
    default:
      throw new Error(`不支援的 provider:${String(body.provider)}`)
  }
}

/* ---------- 模型清單 ---------- */

const KEY_NAMES: Record<ProviderId, string> = {
  google: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
}

/** 一家太慢不該拖住整份清單 */
const LIST_TIMEOUT_MS = 15_000

type RawModel = { id: string; created: number }
type ProviderListing = { configured: boolean; models?: RawModel[]; error?: string }

/**
 * 只回傳 id 與發布時間,篩選與排序由前端處理。
 * ★ 與 src/lib/modelCatalog.ts 的 fetchDirect 是同一份邏輯的兩個副本 ★
 */
async function fetchModelList(id: ProviderId, apiKey: string): Promise<RawModel[] | undefined> {
  const signal = AbortSignal.timeout(LIST_TIMEOUT_MS)
  if (id === 'google') {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
      { headers: { 'x-goog-api-key': apiKey }, signal },
    )
    if (!res.ok) await readError(res, 'Gemini')
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>
    }
    return (data.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => ({ id: (m.name ?? '').replace(/^models\//, ''), created: 0 }))
  }
  if (id === 'openai') {
    const res = await fetch('https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
    })
    if (!res.ok) await readError(res, 'OpenAI')
    const data = (await res.json()) as { data?: Array<{ id: string; created?: number }> }
    return (data.data ?? []).map((m) => ({ id: m.id, created: m.created ?? 0 }))
  }
  if (id === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/models?limit=1000', {
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      signal,
    })
    if (!res.ok) await readError(res, 'Claude')
    const data = (await res.json()) as { data?: Array<{ id: string; created_at?: string }> }
    return (data.data ?? []).map((m) => ({
      id: m.id,
      created: Math.floor((Date.parse(m.created_at ?? '') || 0) / 1000),
    }))
  }
  // OpenRouter 的清單是公開的,由前端直接抓;這裡只回報 Key 有沒有設定
  return undefined
}

async function listModels(): Promise<Record<ProviderId, ProviderListing>> {
  const list = async (id: ProviderId): Promise<ProviderListing> => {
    const apiKey = env(KEY_NAMES[id])
    if (!apiKey) return { configured: false, error: `伺服器未設定 ${KEY_NAMES[id]}` }
    try {
      return { configured: true, models: await fetchModelList(id, apiKey) }
    } catch (err) {
      return { configured: true, error: err instanceof Error ? err.message : '抓取失敗' }
    }
  }
  const [google, openai, anthropic, openrouter] = await Promise.all([
    list('google'),
    list('openai'),
    list('anthropic'),
    list('openrouter'),
  ])
  return { google, openai, anthropic, openrouter }
}

/* ---------- 驗證與入口 ---------- */

async function verifyGoogleToken(authHeader: string | undefined): Promise<string> {
  const token = (authHeader ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token) throw new Error('缺少授權 token')

  const res = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`,
  )
  if (!res.ok) throw new Error('token 無效或已過期,請重新登入')
  const info = (await res.json()) as { aud?: string; email?: string }

  const clientId = env('GOOGLE_CLIENT_ID') || env('VITE_GOOGLE_CLIENT_ID')
  if (!clientId) throw new Error('伺服器未設定 GOOGLE_CLIENT_ID')
  if (info.aud !== clientId) throw new Error('token 不屬於本系統')
  return info.email ?? ''
}

function parseBody(body: unknown): ProxyBody {
  const b = body as Partial<ProxyBody> | undefined
  if (!b || typeof b !== 'object') throw new Error('請求格式錯誤')
  if (!b.provider || !b.model || !Array.isArray(b.files)) throw new Error('缺少必要欄位')
  if (b.files.length === 0) throw new Error('沒有檔案')
  if (b.files.length > MAX_FILES) throw new Error(`檔案數量超過上限(${MAX_FILES})`)
  for (const f of b.files) {
    if (typeof f?.mediaType !== 'string' || typeof f?.data !== 'string') {
      throw new Error('檔案格式錯誤')
    }
  }
  return {
    // 舊版前端不帶 task,一律視為抽取
    task: b.task === 'classify' ? 'classify' : 'extract',
    provider: b.provider,
    model: String(b.model),
    specPrompt: String(b.specPrompt ?? ''),
    hint: String(b.hint ?? ''),
    files: b.files,
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  try {
    const authHeader = Array.isArray(req.headers.authorization)
      ? req.headers.authorization[0]
      : req.headers.authorization
    await verifyGoogleToken(authHeader)
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : '未授權' })
    return
  }

  if ((req.body as { task?: string } | undefined)?.task === 'models') {
    res.status(200).json({ providers: await listModels() })
    return
  }

  let body: ProxyBody
  try {
    body = parseBody(req.body)
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '請求格式錯誤' })
    return
  }

  try {
    const output = await runProvider(body)
    res.status(200).json(body.task === 'classify' ? { meta: output } : { invoice: output })
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'OCR 執行失敗' })
  }
}
