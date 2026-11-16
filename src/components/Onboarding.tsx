import { useCallback, useEffect, useState } from 'react'
import botPhoto from '../assets/bot-photo.png'
import Icon, { type IconName } from './Icon'

// v2:流程改版(拍照即可、AI 自動分組),看過舊版教學的人也再看一次
const STORAGE_KEY = 'billing-bot:onboarded:v2'

type TourStep = {
  title: string
  body: React.ReactNode
  icon: IconName | 'bot'
  tint: string
}

const STEPS: TourStep[] = [
  {
    icon: 'bot',
    tint: '',
    title: '歡迎使用廠商請款助理',
    body: (
      <>
        把廠商請款的單據拍進來,AI 幫你讀出內容、寫進建案的 Google Sheet,
        最後下載這個月的請款表。整個流程只有 <b>3 步</b>。
      </>
    ),
  },
  {
    icon: 'camera',
    tint: 'bg-[var(--ui-accent)]',
    title: '① 選建案和月份,然後拍照',
    body: (
      <>
        發票、報價單、請款單、介紹費申請單<b>全部混在一起拍就好</b>,
        不用分類、不用標註哪張是什麼,也不用先建廠商。電腦上可以直接把照片或 PDF 拖進來。
      </>
    ),
  },
  {
    icon: 'sparkles',
    tint: 'bg-[var(--ui-purple)]',
    title: '② AI 整理,你只要確認',
    body: (
      <>
        AI 會看懂每張照片,把同一家廠商的發票和佐證配成一筆請款。
        沒問題的收成一行;<b>需要你看的會自動展開、標成橘色</b>,對照照片改一下就好。
      </>
    ),
  },
  {
    icon: 'download',
    tint: 'bg-[var(--ui-green)]',
    title: '③ 寫入後下載請款表',
    body: (
      <>
        按「確認並寫入」,資料存進總表與月份分頁(自動檢查重複發票),照片歸檔到雲端硬碟。
        接著一鍵下載<b>本期請款表</b>就完成了。
      </>
    ),
  },
]

export default function Onboarding() {
  // 以 key 重掛載重播教學,所以初始值用 lazy initializer 讀 localStorage 即可
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) !== 'true'
    } catch {
      return false
    }
  })
  const [index, setIndex] = useState(0)

  const finish = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEY, 'true')
    } catch {
      // ignore
    }
    setOpen(false)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish()
      else if (e.key === 'ArrowRight') setIndex((i) => Math.min(i + 1, STEPS.length - 1))
      else if (e.key === 'ArrowLeft') setIndex((i) => Math.max(i - 1, 0))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, finish])

  if (!open) return null

  const step = STEPS[index]
  const isLast = index === STEPS.length - 1

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        className="ui-anim-fade absolute inset-0 bg-black/30 backdrop-blur-sm"
        onClick={finish}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="使用教學"
        className="ui-dialog pb-safe relative w-full max-w-md px-6 pt-8 sm:pb-6"
      >
        <button
          type="button"
          onClick={finish}
          className="ui-btn ui-btn-ghost absolute right-3 top-3 h-8 w-8 rounded-full p-0 text-[var(--ui-ink-2)]"
          aria-label="關閉教學"
        >
          <Icon name="xmark" size={16} />
        </button>

        <div className="flex flex-col items-center text-center">
          {step.icon === 'bot' ? (
            <img
              src={botPhoto}
              alt=""
              className="h-24 w-24 rounded-[22px] border border-[var(--ui-sep)] bg-[#ffe9a8] object-cover shadow-md"
            />
          ) : (
            <span
              className={`grid h-20 w-20 place-items-center rounded-[20px] text-white shadow-md ${step.tint}`}
            >
              <Icon name={step.icon} size={40} strokeWidth={1.5} />
            </span>
          )}
          <h3 className="mt-5 text-[20px] font-semibold tracking-tight">{step.title}</h3>
          <p className="mt-2 min-h-[5.5rem] text-[15px] leading-relaxed text-[var(--ui-ink-2)]">
            {step.body}
          </p>
        </div>

        <div className="mt-4 flex justify-center gap-1.5">
          {STEPS.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setIndex(i)}
              className={`h-2 cursor-pointer rounded-full transition-all ${
                i === index ? 'w-5 bg-[var(--ui-accent)]' : 'w-2 bg-[var(--ui-fill)] hover:bg-[var(--ui-ink-3)]'
              }`}
              aria-label={`第 ${i + 1} 頁`}
            />
          ))}
        </div>

        <div className="mt-5 flex gap-2">
          {index > 0 && (
            <button
              type="button"
              onClick={() => setIndex(index - 1)}
              className="ui-btn ui-btn-lg flex-1"
            >
              上一步
            </button>
          )}
          <button
            type="button"
            onClick={isLast ? finish : () => setIndex(index + 1)}
            className="ui-btn ui-btn-primary ui-btn-lg flex-1"
          >
            {isLast ? '開始使用' : '下一步'}
          </button>
        </div>

        {!isLast && (
          <button
            type="button"
            onClick={finish}
            className="ui-link mx-auto mt-3 block cursor-pointer text-[13px]"
          >
            略過教學
          </button>
        )}
      </div>
    </div>
  )
}

// eslint-disable-next-line react-refresh/only-export-components -- 與教學元件同檔最直觀,HMR 影響可接受
export function resetOnboarding(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}
