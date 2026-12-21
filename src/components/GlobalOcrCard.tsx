import { useState } from 'react'
import { useModelCatalog } from '../hooks/useModelCatalog'
import { effectiveOcr } from '../lib/effectiveOcr'
import type { OcrConfig } from '../lib/google/masterSheet'
import { isListed, type ProviderCatalog } from '../lib/modelCatalog'
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from '../lib/providers'
import { DEFAULT_SPEC_PROMPT, type Settings } from '../lib/settings'
import Icon from './Icon'

/** 先列出最新的幾個,其餘收在「顯示全部」 */
const NEWEST_COUNT = 8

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
  const { catalog, loading, refresh } = useModelCatalog(settings)
  const [saving, setSaving] = useState(false)
  const [flash, setFlash] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const dirty =
    provider !== (ocrConfig?.provider ?? '') ||
    model !== (ocrConfig?.model ?? '') ||
    specPrompt !== (ocrConfig?.specPrompt ?? '')

  const switchProvider = (id: ProviderId) => {
    setProvider(id)
    if (id === ocrConfig?.provider && ocrConfig.model) {
      setModel(ocrConfig.model)
      return
    }
    // 內建的預設型號可能已經下架:清單裡沒有就改用最新的
    const { defaultModel } = PROVIDERS[id]
    const { models } = catalog[id]
    const newest = models.find((m) => m.usable)?.id
    setModel(newest && !isListed(models, defaultModel) ? newest : defaultModel)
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
            {catalog[id].configured === false && (
              <span className="text-[11px] font-normal opacity-70">未設 Key</span>
            )}
          </button>
        ))}
      </div>

      <div className="mt-5">
        <ModelField
          key={provider}
          providerId={provider}
          catalog={catalog[provider]}
          loading={loading}
          onRefresh={refresh}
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
  catalog,
  loading,
  onRefresh,
  value,
  onChange,
}: {
  providerId: ProviderId
  catalog: ProviderCatalog
  loading: boolean
  onRefresh: () => void
  value: string
  onChange: (v: string) => void
}) {
  const [showAll, setShowAll] = useState(false)
  const meta = PROVIDERS[providerId]
  const usable = catalog.models.filter((m) => m.usable).map((m) => m.id)
  const hasList = usable.length > 0
  // 抓不到清單時退回內建的常用型號,至少有得選
  const options = hasList ? usable : meta.defaultModels.map((m) => m.value)
  const shown = showAll ? options : options.slice(0, NEWEST_COUNT)
  const delisted =
    !loading &&
    !catalog.error &&
    catalog.models.length > 0 &&
    value.trim() !== '' &&
    !isListed(catalog.models, value)

  const datalistId = `models-${providerId}`

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={`model-${providerId}`} className="shrink-0 text-sm font-medium">
          模型
        </label>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate text-xs text-[var(--ui-ink-2)]" aria-live="polite">
            {loading
              ? '正在抓取各家最新模型…'
              : catalog.fetchedAt
                ? `${formatTime(catalog.fetchedAt)} 更新`
                : ''}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="ui-btn px-2.5 py-1 text-xs"
          >
            {loading ? (
              <span className="ui-spinner" style={{ width: 12, height: 12, borderWidth: 2 }} />
            ) : (
              <Icon name="refresh" size={13} />
            )}
            重新抓取
          </button>
        </div>
      </div>

      <input
        id={`model-${providerId}`}
        type="text"
        list={datalistId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="ui-input mt-2 block w-full px-3 py-2 font-mono text-sm"
        placeholder="輸入模型 ID,或從下面挑選"
      />
      <datalist id={datalistId}>
        {options.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>

      {delisted && (
        <p className="ui-note ui-note-amber mt-2 px-3 py-2 text-[13px]">
          {meta.displayName} 目前的清單裡沒有「{value.trim()}」,可能已下架或打錯字,建議從下面改選。
        </p>
      )}
      {!loading && catalog.error && (
        <p className="ui-note ui-note-amber mt-2 break-words px-3 py-2 text-[13px]">
          {catalog.configured === false
            ? `${catalog.error},選 ${meta.short} 會無法辨識。`
            : `抓不到最新清單:${catalog.error}`}
        </p>
      )}

      <div className="mt-3">
        <div className="text-xs font-medium text-[var(--ui-ink-2)]">
          {hasList
            ? '最新模型(新的在前,已濾掉語音、繪圖等用不到的)'
            : loading
              ? '常用模型(最新清單抓取中)'
              : '常用模型'}
        </div>
        <div className={`mt-1.5 flex flex-wrap gap-2 ${showAll ? 'max-h-72 overflow-y-auto' : ''}`}>
          {shown.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={m === value}
              onClick={() => onChange(m)}
              className={`ui-frame cursor-pointer px-2.5 py-1 text-xs font-medium transition ${
                m === value
                  ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-strong)]'
                  : 'bg-white hover:bg-[var(--ui-fill-2)]'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        {options.length > NEWEST_COUNT && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="ui-link mt-2 cursor-pointer text-xs"
          >
            {showAll ? '只看最新的' : `顯示全部 ${options.length} 個`}
          </button>
        )}
      </div>
    </div>
  )
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-TW', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
