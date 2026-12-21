/**
 * 各家 AI 廠商目前可用的模型清單(管理後台選模型用)。
 * - 啟用 OCR Proxy 時:API Key 在伺服器,由 api/ocr.ts 的 models 工作代抓 Gemini / OpenAI / Claude
 * - 沒有 Proxy(本機開發):用這台裝置的個人 Key 直接抓
 * - OpenRouter 的清單是公開的,一律由瀏覽器直接抓,不需要 Key
 */
import { fetchModelsViaProxy, isProxyEnabled } from './ocrProxy'
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from './providers'
import type { Settings } from './settings'

/** created 是 Unix 秒,只拿來排序;廠商沒提供時為 0 */
export type RawModel = { id: string; created: number }
/** usable:看起來能用來讀單據(讀圖 + 輸出文字);語音、繪圖等用途的為 false */
export type ModelInfo = RawModel & { usable: boolean }

export type ProviderCatalog = {
  /** 由新到舊 */
  models: ModelInfo[]
  fetchedAt: number | null
  error: string | null
  /** 這家的 API Key 是否已設定;null = 還不知道 */
  configured: boolean | null
}
export type ModelCatalog = Record<ProviderId, ProviderCatalog>

/* ---------- 篩選與排序 ---------- */

/** 語音、繪圖、即時、搜尋等特殊用途;codex 與 pro 系列只支援 Responses API,本系統用不到 */
const OPENAI_UNUSABLE =
  /audio|realtime|transcribe|tts|image|search|instruct|codex|deep-research|-pro(-|$)|^gpt-3|^gpt-4(-|$)/
const GOOGLE_UNUSABLE = /image|tts|audio|live|embedding|computer-use|robotics/

function isUsable(provider: ProviderId, id: string): boolean {
  switch (provider) {
    case 'google':
      return id.startsWith('gemini-') && !GOOGLE_UNUSABLE.test(id)
    case 'openai':
      return /^(gpt-|o\d)/.test(id) && !OPENAI_UNUSABLE.test(id)
    default:
      return true
  }
}

function versionOf(id: string): number {
  return Number(/-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0)
}

function newestFirst(a: ModelInfo, b: ModelInfo): number {
  return b.created - a.created || versionOf(b.id) - versionOf(a.id) || a.id.localeCompare(b.id)
}

/**
 * Gemini 的清單沒有發布日期,借用 OpenRouter 上同名模型的日期來排序;
 * 找不到完全同名的就用「最長的前綴」(gemini-x-flash-preview-0901 → gemini-x-flash)。
 */
function borrowDates(models: ModelInfo[], openrouter: ModelInfo[]): ModelInfo[] {
  const known = openrouter
    .filter((m) => m.id.startsWith('google/'))
    .map((m) => ({ id: m.id.slice('google/'.length), created: m.created }))
    .sort((a, b) => b.id.length - a.id.length)
  return models.map((m) => {
    if (m.created) return m
    const hit = known.find((k) => m.id === k.id || m.id.startsWith(`${k.id}-`))
    return hit ? { ...m, created: hit.created } : m
  })
}

/** 目前使用的模型是否還在廠商清單上(簡稱視為在:claude-x 對 claude-x-20260101) */
export function isListed(models: ModelInfo[], model: string): boolean {
  const id = model.trim()
  return models.some((m) => m.id === id || m.id.startsWith(`${id}-`))
}

/* ---------- 抓取 ---------- */

async function getJson(label: string, url: string, init: RequestInit): Promise<unknown> {
  const res = await fetch(url, init)
  if (!res.ok) throw new Error(`${label} 回應 ${res.status}`)
  return res.json()
}

async function fetchOpenRouter(signal?: AbortSignal): Promise<ModelInfo[]> {
  const data = (await getJson('OpenRouter', 'https://openrouter.ai/api/v1/models', { signal })) as {
    data?: Array<{
      id: string
      created?: number
      architecture?: { input_modalities?: string[]; output_modalities?: string[] }
      supported_parameters?: string[]
    }>
  }
  return (data.data ?? []).map((m) => ({
    id: m.id,
    created: m.created ?? 0,
    // 讀圖、只輸出文字、支援結構化輸出;「:batch」是批次專用,即時呼叫不能用
    usable:
      !!m.architecture?.input_modalities?.includes('image') &&
      (m.architecture.output_modalities ?? ['text']).every((o) => o === 'text') &&
      !!m.supported_parameters?.includes('structured_outputs') &&
      !m.id.endsWith(':batch'),
  }))
}

/** 用個人 Key 直連(沒有 Proxy 時)。★ 與 api/ocr.ts 的 fetchModelList 是同一份邏輯的兩個副本 ★ */
async function fetchDirect(
  id: Exclude<ProviderId, 'openrouter'>,
  apiKey: string,
  signal?: AbortSignal,
): Promise<RawModel[]> {
  if (id === 'google') {
    const data = (await getJson(
      'Gemini',
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
      { headers: { 'x-goog-api-key': apiKey }, signal },
    )) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> }
    return (data.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => ({ id: (m.name ?? '').replace(/^models\//, ''), created: 0 }))
  }
  if (id === 'openai') {
    const data = (await getJson('OpenAI', 'https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
    })) as { data?: Array<{ id: string; created?: number }> }
    return (data.data ?? []).map((m) => ({ id: m.id, created: m.created ?? 0 }))
  }
  const data = (await getJson('Claude', 'https://api.anthropic.com/v1/models?limit=1000', {
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    signal,
  })) as { data?: Array<{ id: string; created_at?: string }> }
  return (data.data ?? []).map((m) => ({
    id: m.id,
    created: Math.floor((Date.parse(m.created_at ?? '') || 0) / 1000),
  }))
}

export type ProviderListing = { configured: boolean | null; models?: RawModel[]; error?: string }

async function fetchKeyedListings(
  settings: Settings,
  signal?: AbortSignal,
): Promise<Record<ProviderId, ProviderListing>> {
  if (isProxyEnabled()) {
    try {
      return await fetchModelsViaProxy(signal)
    } catch (err) {
      const failed: ProviderListing = { configured: null, error: messageOf(err) }
      return { google: failed, openai: failed, anthropic: failed, openrouter: { configured: null } }
    }
  }
  const direct = async (id: ProviderId): Promise<ProviderListing> => {
    const apiKey = settings.providers[id].apiKey.trim()
    if (!apiKey) {
      return { configured: false, error: `這台裝置還沒輸入 ${PROVIDERS[id].displayName} API Key` }
    }
    if (id === 'openrouter') return { configured: true }
    try {
      return { configured: true, models: await fetchDirect(id, apiKey, signal) }
    } catch (err) {
      return { configured: true, error: messageOf(err) }
    }
  }
  const [google, openai, anthropic, openrouter] = await Promise.all([
    direct('google'),
    direct('openai'),
    direct('anthropic'),
    direct('openrouter'),
  ])
  return { google, openai, anthropic, openrouter }
}

/** 一次抓所有廠商。單一家失敗不影響其他家,抓不到的沿用 previous 的清單並附上原因 */
export async function fetchCatalog(
  settings: Settings,
  previous: ModelCatalog,
  signal?: AbortSignal,
): Promise<ModelCatalog> {
  const [listings, publicList] = await Promise.all([
    fetchKeyedListings(settings, signal),
    fetchOpenRouter(signal).then(
      (models) => ({ models, error: undefined }),
      (err: unknown) => ({ models: undefined, error: messageOf(err) }),
    ),
  ])

  const now = Date.now()
  const build = (id: ProviderId): ProviderCatalog => {
    const { configured, error } = listings[id]
    let models: ModelInfo[] | undefined
    if (id === 'openrouter') models = publicList.models
    else {
      models = listings[id].models?.map((m) => ({ ...m, usable: isUsable(id, m.id) }))
      if (id === 'google' && models) {
        models = borrowDates(models, publicList.models ?? previous.openrouter.models)
      }
    }
    return {
      models: models ? [...models].sort(newestFirst) : previous[id].models,
      fetchedAt: models ? now : previous[id].fetchedAt,
      error: error ?? (id === 'openrouter' ? publicList.error : undefined) ?? null,
      configured,
    }
  }
  return {
    google: build('google'),
    openai: build('openai'),
    anthropic: build('anthropic'),
    openrouter: build('openrouter'),
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/* ---------- 快取:進後台時先顯示上次的清單,再用最新結果蓋掉 ---------- */

const CACHE_KEY = 'billing-bot:models:v2'

function emptyCatalog(): ModelCatalog {
  const empty = (): ProviderCatalog => ({
    models: [],
    fetchedAt: null,
    error: null,
    configured: null,
  })
  return { google: empty(), openai: empty(), anthropic: empty(), openrouter: empty() }
}

export function loadCachedCatalog(): ModelCatalog {
  const catalog = emptyCatalog()
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}') as Partial<
      Record<ProviderId, { models: ModelInfo[]; fetchedAt: number }>
    >
    for (const id of PROVIDER_IDS) {
      const hit = raw[id]
      if (Array.isArray(hit?.models)) {
        catalog[id] = { ...catalog[id], models: hit.models, fetchedAt: hit.fetchedAt }
      }
    }
  } catch {
    // 快取壞掉就當沒有
  }
  return catalog
}

export function saveCachedCatalog(catalog: ModelCatalog): void {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify(
        Object.fromEntries(
          PROVIDER_IDS.filter((id) => catalog[id].fetchedAt).map((id) => [
            id,
            { models: catalog[id].models, fetchedAt: catalog[id].fetchedAt },
          ]),
        ),
      ),
    )
  } catch {
    // 空間不足時不快取,下次進來重抓即可
  }
}
