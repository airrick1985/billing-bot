import { useState } from 'react'
import { effectiveOcr } from '../lib/effectiveOcr'
import type { OcrConfig } from '../lib/google/masterSheet'
import { isProxyEnabled } from '../lib/ocrProxy'
import { PROVIDERS, type ProviderId } from '../lib/providers'
import type { ProviderConfig, Settings } from '../lib/settings'
import Icon from './Icon'

/**
 * 個人 API Key 設定:只在「未啟用雲端 Proxy」時才需要(例如本機開發)。
 * Key 屬於個人,只存本機瀏覽器;Provider/模型由管理者的全域設定決定。
 *
 * 已設定時收成一行不佔位置;尚未設定時展開並標成需要處理 —— 沒有它 AI 無法辨識。
 */
export default function ApiKeyBar({
  settings,
  ocrConfig,
  onUpdateProvider,
}: {
  settings: Settings
  ocrConfig: OcrConfig | null
  onUpdateProvider: (id: ProviderId, patch: Partial<ProviderConfig>) => void
}) {
  const [show, setShow] = useState(false)
  const [open, setOpen] = useState(false)

  if (isProxyEnabled()) return null

  const target = effectiveOcr(settings, ocrConfig)
  const meta = PROVIDERS[target.provider]
  const value = settings.providers[target.provider].apiKey
  const missing = value.trim() === ''
  const expanded = missing || open

  return (
    <div className={`ui-card-sm overflow-hidden ${missing ? 'ring-1 ring-[var(--ui-amber)]' : ''}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={missing}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left disabled:cursor-default"
      >
        <span
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white ${
            missing ? 'bg-[var(--ui-amber)]' : 'bg-[var(--ui-ink-3)]'
          }`}
        >
          <Icon name="key" size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium">個人 {meta.displayName} API Key</span>
          <span
            className={`block text-[13px] ${
              missing ? 'text-[var(--ui-amber-strong)]' : 'text-[var(--ui-ink-2)]'
            }`}
          >
            {missing ? '還沒設定,AI 沒辦法辨識照片' : '已設定,只存在這台裝置'}
          </span>
        </span>
        {!missing && (
          <Icon
            name="chevronDown"
            size={16}
            className={`text-[var(--ui-ink-3)] transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        )}
      </button>
      {expanded && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--ui-sep)] px-4 py-3">
          <input
            type={show ? 'text' : 'password'}
            value={value}
            onChange={(e) => onUpdateProvider(target.provider, { apiKey: e.target.value })}
            placeholder={meta.keyPlaceholder}
            autoComplete="off"
            spellCheck={false}
            aria-label={`${meta.displayName} API Key`}
            className="ui-input min-w-0 flex-1 px-3 py-1.5 font-mono text-[13px]"
          />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            className="ui-btn shrink-0 px-3 py-1.5 text-[13px]"
          >
            {show ? '隱藏' : '顯示'}
          </button>
          <a
            href={meta.getKeyUrl}
            target="_blank"
            rel="noreferrer"
            className="ui-link shrink-0 text-[13px]"
          >
            取得 Key ↗
          </a>
        </div>
      )}
    </div>
  )
}
