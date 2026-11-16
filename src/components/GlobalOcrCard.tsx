import { useMemo, useState } from 'react'
import { effectiveOcr } from '../lib/effectiveOcr'
import type { OcrConfig } from '../lib/google/masterSheet'
import {
  PROVIDER_IDS,
  PROVIDERS,
  fetchModels,
  isCacheFresh,
  loadCachedModels,
  saveCachedModels,
  type ProviderId,
} from '../lib/providers'
import { DEFAULT_SPEC_PROMPT, type Settings } from '../lib/settings'

/** 全域 OCR 設定(AI Provider / 模型 / SPEC Prompt),僅管理者可編輯,存系統主檔 */
export default function GlobalOcrCard({
  settings,
  ocrConfig,
  onSave,
}: {
  settings: Settings
  ocrConfig: OcrConfig | null
  onSave: (config: OcrConfig) => Promise<void>
}) {
  const init = effectiveOcr(settings, ocrConfig)
  const [provider, setProvider] = useState<ProviderId>(init.provider)
  const [model, setModel] = useState(init.model)
  const [specPrompt, setSpecPrompt] = useState(init.specPrompt)
  const [saving, setSaving] = useState(false)
  const [flash, setFlash] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const dirty =
    provider !== (ocrConfig?.provider ?? '') ||
    model !== (ocrConfig?.model ?? '') ||
    specPrompt !== (ocrConfig?.specPrompt ?? '')

  const switchProvider = (id: ProviderId) => {
    setProvider(id)
    setModel(PROVIDERS[id].defaultModel)
  }

  const save = async () => {
    if (!model.trim()) {
      setFlash({ kind: 'err', text: '請先選擇模型' })
      return
    }
    setSaving(true)
    setFlash(null)
    try {
      await onSave({ provider, model: model.trim(), specPrompt })
      setFlash({ kind: 'ok', text: '已儲存,所有使用者立即生效' })
    } catch (err) {
      setFlash({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="ui-card p-4 sm:p-6">
      <div className="flex items-baseline justify-between">
        <div>
          <h2 className="text-lg font-semibold">全域 OCR 設定</h2>
          <p className="mt-1 text-sm text-[var(--ui-ink-2)]">
            AI Provider、模型與 SPEC Prompt,全公司共用,儲存後所有使用者立即生效。
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {PROVIDER_IDS.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => switchProvider(id)}
            className={`ui-btn px-3 py-1.5 text-sm ${
              id === provider ? 'ui-btn-dark' : ''
            }`}
          >
            {PROVIDERS[id].short}
          </button>
        ))}
      </div>

      <div className="mt-5">
        <ModelField
          key={provider}
          providerId={provider}
          apiKey={settings.providers[provider].apiKey}
          value={model}
          onChange={setModel}
        />
      </div>

      <div className="mt-5">
        <div className="flex items-baseline justify-between">
          <label htmlFor="spec-prompt" className="text-sm font-medium">
            SPEC Prompt
          </label>
          <button
            type="button"
            onClick={() => {
              if (confirm('把 SPEC Prompt 重設為系統預設?當前內容會被覆蓋。')) {
                setSpecPrompt(DEFAULT_SPEC_PROMPT)
              }
            }}
            className="ui-link text-xs"
          >
            重設為預設
          </button>
        </div>
        <textarea
          id="spec-prompt"
          value={specPrompt}
          onChange={(e) => setSpecPrompt(e.target.value)}
          rows={14}
          className="ui-textarea mt-2 block w-full bg-[var(--ui-fill-2)] px-3 py-2 font-mono text-xs leading-relaxed focus:bg-white"
          spellCheck={false}
        />
      </div>

      <div className="mt-4 flex items-center justify-end gap-3">
        {dirty && (
          <span className="ui-badge ui-badge-amber px-2 py-0.5 text-xs">尚未儲存</span>
        )}
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="ui-btn ui-btn-primary px-4 py-2 text-sm"
        >
          {saving ? '儲存中…' : '儲存全域設定'}
        </button>
      </div>
      {flash && (
        <p
          className={`ui-note mt-3 px-3.5 py-2.5 text-sm font-medium ${
            flash.kind === 'ok'
              ? 'ui-note-green'
              : 'ui-note-red'
          }`}
        >
          {flash.kind === 'ok' ? '✓ ' : '⚠ '}
          {flash.text}
        </p>
      )}
    </section>
  )
}

function ModelField({
  providerId,
  apiKey,
  value,
  onChange,
}: {
  providerId: ProviderId
  apiKey: string
  value: string
  onChange: (v: string) => void
}) {
  const meta = PROVIDERS[providerId]
  const [cache, setCache] = useState(() => loadCachedModels(providerId))
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mergedModels = useMemo(() => {
    const set = new Set<string>()
    meta.defaultModels.forEach((m) => set.add(m.value))
    cache.models.forEach((m) => set.add(m))
    if (value) set.add(value)
    return Array.from(set).sort()
  }, [meta, cache.models, value])

  const loadLatest = async () => {
    setLoading(true)
    setError(null)
    try {
      const models = await fetchModels(providerId, apiKey)
      saveCachedModels(providerId, models)
      setCache({ models, fetchedAt: Date.now() })
    } catch (err) {
      setError(err instanceof Error ? err.message : '載入失敗')
    } finally {
      setLoading(false)
    }
  }

  const datalistId = `models-${providerId}`
  const fresh = isCacheFresh(cache.fetchedAt)

  return (
    <div>
      <div className="flex items-baseline justify-between">
        <label htmlFor={`model-${providerId}`} className="text-sm font-medium">
          模型
        </label>
        <button
          type="button"
          onClick={loadLatest}
          disabled={loading || !apiKey.trim()}
          title={!apiKey.trim() ? '需要個人 API Key 才能抓模型清單(也可直接輸入模型 ID)' : undefined}
          className="ui-link text-xs disabled:cursor-not-allowed disabled:text-[var(--ui-ink-3)] disabled:no-underline disabled:hover:bg-transparent"
        >
          {loading ? '載入中…' : '載入最新'}
        </button>
      </div>

      <input
        id={`model-${providerId}`}
        type="text"
        list={datalistId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="ui-input mt-2 block w-full px-3 py-2 font-mono text-sm"
        placeholder={meta.defaultModel}
      />
      <datalist id={datalistId}>
        {mergedModels.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>

      <div className="mt-3">
        <div className="text-xs font-medium text-[var(--ui-ink-2)]">推薦預設</div>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {meta.defaultModels.map((m) => {
            const selected = m.value === value
            return (
              <button
                key={m.value}
                type="button"
                onClick={() => onChange(m.value)}
                className={`ui-frame px-2.5 py-1 text-xs font-medium transition ${
                  selected
                    ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-strong)]'
                    : 'bg-white hover:bg-[var(--ui-fill-2)]'
                }`}
                title={m.hint}
              >
                {m.value}
              </button>
            )
          })}
        </div>
      </div>

      {cache.models.length > 0 && (
        <details className="ui-frame mt-3 bg-[var(--ui-fill-2)]">
          <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium">
            已載入 <b>{cache.models.length}</b> 個模型
            <span className="ml-2 font-medium text-[var(--ui-ink-2)]">
              ({fresh ? '24 小時內' : '已過期,建議重新載入'})
            </span>
          </summary>
          <div className="max-h-56 overflow-y-auto border-t border-[var(--ui-sep)] bg-white px-3 py-2">
            <div className="flex flex-wrap gap-1">
              {cache.models.map((m) => {
                const selected = m === value
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChange(m)}
                    className={`ui-frame px-2 py-0.5 font-mono text-[11px] transition ${
                      selected
                        ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-strong)]'
                        : 'bg-white hover:bg-[var(--ui-fill-2)]'
                    }`}
                  >
                    {m}
                  </button>
                )
              })}
            </div>
          </div>
        </details>
      )}

      {error && (
        <p className="ui-note ui-note-red mt-2 px-2.5 py-1.5 text-xs">
          {error}
        </p>
      )}
    </div>
  )
}
