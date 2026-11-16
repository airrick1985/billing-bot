/**
 * AI 處理中的畫面。
 *
 * 等待最怕「不知道它在幹嘛、還要多久」,所以把三件事攤開講:
 * 看懂每張照片 → 配成一筆一筆請款 → 讀出請款欄位。
 * 每一步都有明確的完成/進行中狀態與數字,分組完成後直接列出找到哪幾家廠商。
 */
import botPhoto from '../../assets/bot-photo.png'
import type { Progress } from '../../hooks/useBillingFlow'
import Icon from '../Icon'

type StepState = 'todo' | 'active' | 'done'

const ORDER: Progress['phase'][] = ['prepare', 'classify', 'group', 'extract']

export default function ProcessingStage({
  progress,
  onCancel,
}: {
  progress: Progress | null
  onCancel: () => void
}) {
  const phase = progress?.phase ?? 'prepare'
  const at = ORDER.indexOf(phase)
  const stateOf = (p: Progress['phase']): StepState => {
    const i = ORDER.indexOf(p)
    return i < at ? 'done' : i === at ? 'active' : 'todo'
  }

  const classify = progress?.classify ?? { done: 0, total: 0 }
  const extract = progress?.extract ?? { done: 0, total: 0 }
  const found = progress?.found ?? []

  // 整體進度:看懂照片佔一半、讀欄位佔一半(分組是瞬間的)
  const classifyRatio = classify.total > 0 ? classify.done / classify.total : at > 1 ? 1 : 0
  const extractRatio = extract.total > 0 ? extract.done / extract.total : 0
  const overall = Math.round((classifyRatio * 0.5 + extractRatio * 0.5) * 100)

  return (
    <section className="mx-auto max-w-xl">
      <div className="ui-card ui-anim-pop overflow-hidden">
        <div className="flex flex-col items-center px-6 pb-5 pt-8 text-center">
          <div className="relative">
            <img
              src={botPhoto}
              alt=""
              className="h-20 w-20 rounded-full border border-[var(--ui-sep)] bg-[#ffe9a8] object-cover shadow-md"
            />
            <span className="absolute -bottom-1 -right-1 grid h-8 w-8 place-items-center rounded-full bg-white shadow ring-[0.5px] ring-[var(--ui-sep)]">
              <span className="ui-spinner" style={{ width: 18, height: 18 }} />
            </span>
          </div>
          <h2 className="mt-4 text-[20px] font-semibold tracking-tight">AI 正在整理你的單據</h2>
          <p className="mt-1 text-[13px] text-[var(--ui-ink-2)]">
            不用守著,完成後會自動帶你去確認。請先不要關閉這個頁面。
          </p>
          <div className="ui-progress mt-5 w-full" role="progressbar" aria-valuenow={overall} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${Math.max(overall, 4)}%` }} />
          </div>
        </div>

        <ol className="divide-y divide-[var(--ui-sep)] border-t border-[var(--ui-sep)]">
          <Step
            state={phase === 'prepare' ? 'active' : stateOf('classify')}
            title="看懂每一張照片"
            detail={
              phase === 'prepare'
                ? '準備中…'
                : stateOf('classify') === 'done'
                  ? `${classify.total} 張都看完了`
                  : `判斷是發票、請款單還是介紹費申請單(${classify.done} / ${classify.total})`
            }
          />
          <Step
            state={stateOf('group')}
            title="配成一筆一筆的請款"
            detail={
              stateOf('group') === 'done'
                ? `整理出 ${found.length} 筆需要讀取的請款`
                : '把同一家廠商的發票和佐證放在一起'
            }
          >
            {found.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {found.map((name, i) => (
                  <li key={`${name}-${i}`} className="ui-badge ui-badge-blue px-2.5 py-1 text-[12px]">
                    {name}
                  </li>
                ))}
              </ul>
            )}
          </Step>
          <Step
            state={stateOf('extract')}
            title="讀出請款欄位"
            detail={
              stateOf('extract') === 'active'
                ? `金額、發票號碼、請款內容…(${extract.done} / ${extract.total})`
                : '金額、發票號碼、請款內容、請款項目'
            }
          />
        </ol>

        <div className="border-t border-[var(--ui-sep)] px-6 py-3 text-center">
          <button type="button" onClick={onCancel} className="ui-btn ui-btn-ghost px-4 py-2 text-[15px] text-[var(--ui-accent)]">
            取消
          </button>
        </div>
      </div>
    </section>
  )
}

function Step({
  state,
  title,
  detail,
  children,
}: {
  state: StepState
  title: string
  detail: string
  children?: React.ReactNode
}) {
  return (
    <li className="flex items-start gap-3 px-6 py-3.5">
      <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center">
        {state === 'done' ? (
          <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--ui-green)] text-white">
            <Icon name="check" size={14} strokeWidth={2.6} />
          </span>
        ) : state === 'active' ? (
          <span className="ui-spinner" />
        ) : (
          <span className="h-5 w-5 rounded-full border-[1.5px] border-[var(--ui-ink-3)] opacity-50" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p
          className={`text-[15px] ${
            state === 'todo' ? 'text-[var(--ui-ink-3)]' : 'font-semibold text-[var(--ui-ink)]'
          }`}
        >
          {title}
        </p>
        <p className="text-[13px] text-[var(--ui-ink-2)]">{detail}</p>
        {children}
      </div>
    </li>
  )
}
