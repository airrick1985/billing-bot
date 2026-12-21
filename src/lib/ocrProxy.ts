/**
 * OCR Proxy 前端:部署時設 VITE_OCR_PROXY_URL(例如 /api/ocr),
 * AI 呼叫改走後端,API Key 由伺服器環境變數保管,前端不再需要輸入。
 *
 * 後端同一支函式處理三種工作(task):
 * - extract:一筆請款的所有照片 → 請款欄位(invoiceSchema)
 * - classify:單張照片 → 單據種類與配對用的關鍵資訊(photoMetaSchema)
 * - models:用伺服器的 API Key 抓各家目前可用的模型(管理後台用)
 */
import { getAccessToken } from './google/auth'
import type { ProviderListing } from './modelCatalog'
import { invoiceSchema, photoMetaSchema, type Invoice, type RawPhotoMeta } from './ocrSchema'
import type { ProviderId } from './providers'

export function getProxyUrl(): string {
  return ((import.meta.env.VITE_OCR_PROXY_URL as string | undefined) ?? '').trim()
}

export function isProxyEnabled(): boolean {
  return getProxyUrl() !== ''
}

export type ProxyFile = {
  /** MIME type,如 image/jpeg、application/pdf */
  mediaType: string
  /** base64(不含 data: 前綴) */
  data: string
}

export type ProxyRequest = {
  provider: ProviderId
  model: string
  specPrompt: string
  hint: string
  files: ProxyFile[]
}

type ProxyTask = 'extract' | 'classify' | 'models'

async function callProxy(
  task: ProxyTask,
  params: ProxyRequest | null,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const token = await getAccessToken()
  const res = await fetch(getProxyUrl(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...params, task }),
    signal,
  })

  // 平台層錯誤(函式崩潰、逾時、Payload 過大)回的是純文字/HTML 而非 JSON,
  // 先讀成文字才能把 Vercel 的錯誤碼帶出來,否則只會看到一個沒線索的狀態碼。
  const raw = await res.text()
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    const code = /\b[A-Z][A-Z_]{7,}\b/.exec(raw)?.[0] ?? raw.trim().slice(0, 60)
    throw new Error(`OCR Proxy 回應異常(${res.status}${code ? ` ${code}` : ''})`)
  }

  if (!res.ok) {
    const err = (data as { error?: string }).error
    throw new Error(err || `OCR Proxy 錯誤(${res.status})`)
  }
  return data as Record<string, unknown>
}

export async function runOcrViaProxy(
  params: ProxyRequest,
  signal?: AbortSignal,
): Promise<Invoice> {
  const data = await callProxy('extract', params, signal)
  const parsed = invoiceSchema.safeParse(data.invoice)
  if (!parsed.success) {
    throw new Error('OCR Proxy 回傳的資料格式不符')
  }
  return parsed.data
}

export async function classifyViaProxy(
  params: ProxyRequest,
  signal?: AbortSignal,
): Promise<RawPhotoMeta> {
  const data = await callProxy('classify', params, signal)
  const parsed = photoMetaSchema.safeParse(data.meta)
  if (!parsed.success) {
    throw new Error('OCR Proxy 回傳的分類格式不符(後端可能尚未更新)')
  }
  return parsed.data
}

export async function fetchModelsViaProxy(
  signal?: AbortSignal,
): Promise<Record<ProviderId, ProviderListing>> {
  const data = await callProxy('models', null, signal)
  return data.providers as Record<ProviderId, ProviderListing>
}
