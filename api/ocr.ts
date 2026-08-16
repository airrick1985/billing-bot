/**
 * OCR Proxy(Vercel Serverless Function)。
 * - AI Provider 的 API Key 只存在伺服器環境變數,前端不接觸。
 * - 驗證:請求需帶 Google OAuth access token,且 token 的 aud 必須是本系統的 Client ID
 *   (代表使用者通過了我們的 OAuth 同意畫面/測試使用者名單)。
 *
 * 為什麼直接打 REST 而不用 ai SDK:
 *   ai v6 在頂層會拉進 @ai-sdk/gateway → @vercel/oidc(CJS),Vercel 依根目錄
 *   package.json 的 "type": "module" 把函式打包成 ESM 後,該套件的 dynamic
 *   require 會在冷啟動炸掉(FUNCTION_INVOCATION_FAILED,整支函式回 500)。
 *   這裡只用 fetch,函式沒有任何重量級相依,不會再有打包格式問題。
 *   前端(本機開發、個人 Key 直連)仍走 ai SDK,不受影響。
 *
 * Vercel 環境變數:
 *   GOOGLE_CLIENT_ID(或沿用 VITE_GOOGLE_CLIENT_ID)
 *   GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY / OPENROUTER_API_KEY(至少設一個)
 */
import { z } from 'zod'
import { invoiceSchema } from '../src/lib/ocrSchema'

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
type ProxyBody = {
  provider: ProviderId
  model: string
  specPrompt: string
  hint: string
  files: ProxyFile[]
}

type JsonSchema = Record<string, unknown>

const MAX_FILES = 20

function env(name: string): string {
  return (process.env[name] ?? '').trim()
}

function isPdf(mediaType: string): boolean {
  return mediaType === 'application/pdf'
}

/* ---------- JSON Schema:以 src/lib/ocrSchema.ts 的 zod 定義為唯一來源 ---------- */

/** 各家結構化輸出都不吃 $schema / 數值範圍等關鍵字,一律移除 */
function stripUnsupported(node: JsonSchema): JsonSchema {
  const out: JsonSchema = {}
  for (const [key, value] of Object.entries(node)) {
    if (key === '$schema' || key === 'minimum' || key === 'maximum' || key === 'multipleOf') {
      continue
    }
    if (key === 'properties' && value && typeof value === 'object') {
      const props: JsonSchema = {}
      for (const [k, v] of Object.entries(value as JsonSchema)) {
        props[k] = stripUnsupported(v as JsonSchema)
      }
      out[key] = props
    } else if (key === 'items' && value && typeof value === 'object') {
      out[key] = stripUnsupported(value as JsonSchema)
    } else {
      out[key] = value
    }
  }
  return out
}

/** Gemini 的 Schema 是 OpenAPI 子集:型別名稱要大寫,且不吃 additionalProperties */
function toGeminiSchema(node: JsonSchema): JsonSchema {
  const out: JsonSchema = {}
  for (const [key, value] of Object.entries(node)) {
    if (key === 'additionalProperties') continue
    if (key === 'type' && typeof value === 'string') {
      out[key] = value.toUpperCase()
    } else if (key === 'properties' && value && typeof value === 'object') {
      const props: JsonSchema = {}
      for (const [k, v] of Object.entries(value as JsonSchema)) {
        props[k] = toGeminiSchema(v as JsonSchema)
      }
      out[key] = props
    } else if (key === 'items' && value && typeof value === 'object') {
      out[key] = toGeminiSchema(value as JsonSchema)
    } else {
      out[key] = value
    }
  }
  return out
}

const BASE_SCHEMA = stripUnsupported(z.toJSONSchema(invoiceSchema) as JsonSchema)
const GEMINI_SCHEMA = toGeminiSchema(BASE_SCHEMA)

/* ---------- 各 provider 的呼叫 ---------- */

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
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${provider} 沒有回傳合法 JSON:${text.slice(0, 200)}`)
  }
}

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
          responseSchema: GEMINI_SCHEMA,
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
    throw new Error(`Gemini 沒有回傳內容(finishReason: ${data.candidates?.[0]?.finishReason ?? '未知'})`)
  }
  return parseJsonOutput(text, 'Gemini')
}

/** OpenAI 與 OpenRouter 共用 Chat Completions 介面 */
async function callOpenAiCompatible(body: ProxyBody, provider: 'openai' | 'openrouter'): Promise<unknown> {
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
        json_schema: { name: 'invoice', strict: true, schema: BASE_SCHEMA },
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

  // Claude 以工具呼叫取得結構化輸出:強制使用 extract_invoice,回傳即為 schema 物件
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
          name: 'extract_invoice',
          description: '輸出從單據抽取到的請款欄位',
          input_schema: BASE_SCHEMA,
        },
      ],
      tool_choice: { type: 'tool', name: 'extract_invoice' },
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

  let body: ProxyBody
  try {
    body = parseBody(req.body)
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '請求格式錯誤' })
    return
  }

  try {
    const invoice = await runProvider(body)
    res.status(200).json({ invoice })
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'OCR 執行失敗' })
  }
}
