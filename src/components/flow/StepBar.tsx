/**
 * 流程位置指示:拍照上傳 → 確認 → 下載。
 * 純顯示(不能點),前進後退都靠畫面上的主要按鈕,避免兩套導覽互相打架。
 */
import Icon from '../Icon'

const STEPS = ['拍照上傳', '確認內容', '下載請款表'] as const

export default function StepBar({ current }: { current: 1 | 2 | 3 }) {
  return (
    <ol className="flex items-center gap-1.5 text-[13px]" aria-label="流程進度">
      {STEPS.map((label, i) => {
        const n = i + 1
        const state = n < current ? 'done' : n === current ? 'active' : 'todo'
        return (
          <li key={label} className="flex items-center gap-1.5">
            {i > 0 && (
              <span
                aria-hidden
                className={`h-px w-4 sm:w-6 ${n <= current ? 'bg-[var(--ui-accent)]' : 'bg-[var(--ui-sep)]'}`}
              />
            )}
            <span
              aria-current={state === 'active' ? 'step' : undefined}
              className={`flex items-center gap-1.5 rounded-full py-1 pl-1 pr-2.5 ${
                state === 'active' ? 'bg-[var(--ui-accent-soft)]' : ''
              }`}
            >
              <span
                className={`grid h-5 w-5 place-items-center rounded-full text-[11px] font-semibold ${
                  state === 'todo'
                    ? 'bg-[var(--ui-fill)] text-[var(--ui-ink-2)]'
                    : 'bg-[var(--ui-accent)] text-white'
                }`}
              >
                {state === 'done' ? <Icon name="check" size={12} strokeWidth={2.6} /> : n}
              </span>
              <span
                className={
                  state === 'active'
                    ? 'font-semibold text-[var(--ui-accent-strong)]'
                    : state === 'done'
                      ? 'text-[var(--ui-ink)]'
                      : 'text-[var(--ui-ink-3)]'
                }
              >
                {label}
              </span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}
