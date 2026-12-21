/**
 * 第 1 步:選建案、選月份、把單據拍進來。
 *
 * 使用者在這個畫面只需要做三個決定(哪個建案、哪個月、哪些照片),
 * 不用建廠商、不用標註照片種類 —— 那些交給 AI。
 * 建案記住上次選的、月份預設本月,所以回訪的人通常直接按「拍照」。
 */
import { useEffect, useRef, useState } from 'react'
import type { Project, Role } from '../../lib/google/masterSheet'
import {
  filesFromDataTransfer,
  isInvoiceWithQuote,
  type FileKind,
  type VendorFile,
} from '../../lib/upload'
import Icon from '../Icon'
import { PhotoLightbox, PhotoThumb } from '../PhotoLightbox'
import ActionBar from './ActionBar'
import AssistantHint from './AssistantHint'
import CameraCapture from './CameraCapture'

const KIND_LABEL: Record<FileKind, string> = {
  invoice: '發票',
  quote: '報價/請款單',
  referral: '介紹費單',
  unknown: '其他',
}

type Props = {
  projects: Project[]
  activeProject: Project | null
  onProjectChange: (name: string) => void
  role: Role
  period: { year: number; month: number }
  onPeriodChange: (year: number, month: number) => void
  pending: VendorFile[]
  onAddFiles: (files: File[]) => void
  onRemove: (photoId: string) => void
  /** 已經整理好的請款筆數(從確認畫面回來補拍時 > 0) */
  entryCount: number
  onBackToReview: () => void
  onStart: () => void
  /** 目前不能開始辨識的原因(缺金鑰、建案沒有試算表…);null 表示可以 */
  blockReason: string | null
  error: string | null
  skippedNote: string | null
  onOpenReport: () => void
  /** 個人 API Key 設定列(只有未啟用雲端代理時才有內容) */
  keyBar: React.ReactNode
  /** 這個建案的總表與照片資料夾入口 */
  links: React.ReactNode
}

export default function CaptureStage({
  projects,
  activeProject,
  onProjectChange,
  role,
  period,
  onPeriodChange,
  pending,
  onAddFiles,
  onRemove,
  entryCount,
  onBackToReview,
  onStart,
  blockReason,
  error,
  skippedNote,
  onOpenReport,
  keyBar,
  links,
}: Props) {
  const cameraRef = useRef<HTMLInputElement>(null)
  const libraryRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [lightbox, setLightbox] = useState<number | null>(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  /** 連續拍照開不起來時的說明;之後這一輪就直接用系統相機 */
  const [cameraNote, setCameraNote] = useState<string | null>(null)

  const openCamera = () => {
    // 瀏覽器能直接開鏡頭(需 HTTPS 或 localhost)就用連續拍照,否則退回系統相機
    // (非安全環境下 mediaDevices 不存在,型別定義沒有反映這點)
    if ('mediaDevices' in navigator && navigator.mediaDevices && !cameraNote) setCameraOpen(true)
    else cameraRef.current?.click()
  }

  // 桌機常見做法:截圖後直接貼上
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? [])
      if (files.length === 0) return
      e.preventDefault()
      onAddFiles(files)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [onAddFiles])

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    onAddFiles(e.target.files ? Array.from(e.target.files) : [])
    e.target.value = ''
  }

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    // 整個資料夾拖進來也可以,會展開成裡面的所有檔案
    const nested = await filesFromDataTransfer(e.dataTransfer).catch(() => [])
    onAddFiles(nested.length > 0 ? nested : Array.from(e.dataTransfer.files))
  }

  const shiftMonth = (delta: number) => {
    const d = new Date(period.year, period.month - 1 + delta, 1)
    onPeriodChange(d.getFullYear(), d.getMonth() + 1)
  }
  const today = new Date()
  const isThisMonth =
    period.year === today.getFullYear() && period.month === today.getMonth() + 1

  const readCount = pending.filter((p) => p.meta).length
  const noProject = projects.length === 0
  const canStart = pending.length > 0 && !blockReason

  return (
    <section className="mx-auto max-w-3xl space-y-4">
      <AssistantHint
        title={
          entryCount > 0
            ? '還有漏掉的單據嗎?補拍進來,我會併到對應的那一筆。'
            : '選好建案和月份,把這個月要請款的單據全部拍進來。'
        }
      >
        發票、報價單、請款單、介紹費申請單混在一起拍沒關係,不用分類也不用標註 ——
        我會自己看懂每一張,配成一筆一筆的請款。同一筆的發票和請款單也可以拍在同一張。
      </AssistantHint>

      {/* ---- 建案與月份 ---- */}
      <div className="ui-card divide-y divide-[var(--ui-sep)]">
        <label className="flex items-center gap-3 px-4 py-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--ui-accent)] text-white">
            <Icon name="building" size={17} />
          </span>
          <span className="shrink-0 text-[15px] font-medium">建案</span>
          {noProject ? (
            <span className="ml-auto text-right text-[13px] text-[var(--ui-amber-strong)]">
              {role === 'admin' ? '還沒有建案,請到管理後台新增' : '沒有可用的建案,請聯絡管理者'}
            </span>
          ) : (
            <select
              value={activeProject?.name ?? ''}
              onChange={(e) => onProjectChange(e.target.value)}
              className="ui-select ml-auto min-w-0 max-w-[65%] truncate py-1.5 pl-3 text-[15px] font-semibold"
            >
              {projects.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </label>

        <div className="flex items-center gap-3 px-4 py-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--ui-red)] text-white">
            <Icon name="calendar" size={17} />
          </span>
          <span className="shrink-0 text-[15px] font-medium">請款月份</span>
          <div className="ml-auto flex items-center gap-1.5">
            {!isThisMonth && (
              <button
                type="button"
                onClick={() => onPeriodChange(today.getFullYear(), today.getMonth() + 1)}
                className="ui-link mr-1 cursor-pointer text-[13px]"
              >
                回到本月
              </button>
            )}
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="上個月"
              className="ui-btn h-9 w-9 p-0"
            >
              <Icon name="chevronLeft" size={16} />
            </button>
            <span
              className="min-w-[6.5rem] text-center text-[15px] font-semibold tabular-nums"
              aria-live="polite"
            >
              {period.year} 年 {period.month} 月
            </span>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="下個月"
              className="ui-btn h-9 w-9 p-0"
            >
              <Icon name="chevronRight" size={16} />
            </button>
          </div>
        </div>

        {/* 一開始就能打開這個建案的總表與照片資料夾,不用等寫入完成 */}
        {activeProject && (
          <div className="flex items-center gap-2 px-4 py-2.5">
            <span className="mr-auto shrink-0 text-[13px] text-[var(--ui-ink-2)]">快速開啟</span>
            {links}
          </div>
        )}
      </div>

      {activeProject && !activeProject.sheetId && (
        <p className="ui-note ui-note-amber px-4 py-3 text-[13px]">
          這個建案還沒有設定 Google Sheet,辨識後無法寫入。請管理者到「管理後台」補上。
        </p>
      )}

      {keyBar}

      {/* ---- 拍照 / 上傳 ---- */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => void onDrop(e)}
        className={`ui-card p-4 transition sm:p-5 ${
          dragging ? 'ring-2 ring-[var(--ui-accent)]' : ''
        }`}
      >
        <input
          ref={cameraRef}
          type="file"
          hidden
          accept="image/*"
          capture="environment"
          onChange={pick}
        />
        <input
          ref={libraryRef}
          type="file"
          hidden
          multiple
          accept="image/*,.pdf,.heic,.heif"
          onChange={pick}
        />

        {/* 手機:兩顆大按鈕,拍照是主角 */}
        <div className="grid grid-cols-2 gap-3 sm:hidden">
          <button
            type="button"
            onClick={openCamera}
            className="flex h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl bg-[var(--ui-accent)] text-white shadow-[0_2px_8px_rgba(0,122,255,0.35)] transition active:scale-[0.98] active:bg-[#0064d2]"
          >
            <Icon name="camera" size={34} strokeWidth={1.5} />
            <span className="text-[16px] font-semibold">連續拍照</span>
          </button>
          <button
            type="button"
            onClick={() => libraryRef.current?.click()}
            className="flex h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl bg-[var(--ui-accent-soft)] text-[var(--ui-accent-strong)] transition active:scale-[0.98] active:bg-[#d6e9ff]"
          >
            <Icon name="photo" size={34} strokeWidth={1.5} />
            <span className="text-[16px] font-semibold">從相簿選</span>
          </button>
        </div>

        {/* 桌機:拖放區 */}
        <button
          type="button"
          onClick={() => libraryRef.current?.click()}
          className={`ui-focusable hidden w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed px-6 py-10 transition sm:flex ${
            dragging
              ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)]'
              : 'border-[rgba(60,60,67,0.25)] bg-[var(--ui-fill-2)] hover:border-[var(--ui-accent)] hover:bg-[var(--ui-accent-soft)]'
          }`}
        >
          <span className="grid h-14 w-14 place-items-center rounded-full bg-white text-[var(--ui-accent)] shadow-sm ring-[0.5px] ring-[var(--ui-sep)]">
            <Icon name="tray" size={28} strokeWidth={1.5} />
          </span>
          <span className="text-[17px] font-semibold">把照片或 PDF 拖到這裡</span>
          <span className="text-[13px] text-[var(--ui-ink-2)]">
            或<span className="mx-1 font-semibold text-[var(--ui-accent)]">點一下選擇檔案</span>
            ・也可以直接貼上(⌘V)・整個資料夾拖進來也行
          </span>
        </button>

        {pending.length > 0 ? (
          <div className="mt-4">
            <div className="flex items-baseline justify-between">
              <p className="text-[13px] font-semibold">
                已加入 {pending.length} 張
                <span className="ml-1.5 font-normal text-[var(--ui-ink-2)]">
                  {readCount === pending.length
                    ? 'AI 都看過了,點縮圖可放大檢查'
                    : readCount > 0
                      ? `AI 已先看懂 ${readCount} 張…`
                      : '點縮圖可放大檢查'}
                </span>
              </p>
            </div>
            <ul className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">
              {pending.map((p, i) => (
                <li key={p.relativePath} className="relative">
                  <PhotoThumb
                    file={p}
                    onClick={() => setLightbox(i)}
                    className="aspect-square w-full"
                  />
                  {/* AI 邊拍邊看:看懂了就標出它是什麼,使用者當下就知道這張有沒有拍清楚 */}
                  {p.meta ? (
                    <span className="pointer-events-none absolute inset-x-1 bottom-1 truncate rounded-md bg-[rgba(29,29,31,0.72)] px-1 py-0.5 text-center text-[10px] font-medium leading-tight text-white backdrop-blur-sm">
                      {isInvoiceWithQuote(p) ? '發票+請款單' : KIND_LABEL[p.kind]}
                    </span>
                  ) : (
                    !p.classifyError && (
                      <span className="pointer-events-none absolute bottom-1 left-1 grid h-5 w-5 place-items-center rounded-full bg-white/90 shadow-sm">
                        <span className="ui-spinner" style={{ width: 12, height: 12, borderWidth: 2 }} />
                      </span>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() => onRemove(p.relativePath)}
                    aria-label={`移除 ${p.name}`}
                    className="absolute -right-1.5 -top-1.5 grid h-6 w-6 cursor-pointer place-items-center rounded-full bg-[rgba(60,60,67,0.78)] text-white shadow-sm transition hover:bg-[var(--ui-red)]"
                  >
                    <Icon name="xmark" size={12} strokeWidth={2.6} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-3 text-center text-[13px] text-[var(--ui-ink-2)] sm:hidden">
            {cameraNote ? '一次拍一張,拍完再按一次繼續拍下一張' : '快門可以一直按,整疊單據拍完再按「完成」'}
          </p>
        )}

        {cameraNote && (
          <p className="ui-note mt-3 px-3 py-2 text-[13px] text-[var(--ui-ink-2)] sm:hidden">
            {cameraNote}
          </p>
        )}

        {skippedNote && (
          <p className="ui-note ui-note-amber mt-3 px-3 py-2 text-[13px]">{skippedNote}</p>
        )}
      </div>

      {error && (
        <div className="ui-note ui-note-red flex items-start gap-2.5 px-4 py-3 text-[13px]">
          <Icon name="warning" size={18} className="mt-0.5" />
          <div>
            <p className="font-semibold">辨識沒有成功,照片都還在,可以直接再試一次</p>
            <p className="mt-0.5 break-words opacity-80">{error}</p>
          </div>
        </div>
      )}

      {/* 不用再拍照的捷徑:用綠色和主流程的藍色「開始辨識」區分 */}
      <div className="ui-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--ui-green-soft)] text-[var(--ui-green-strong)]">
            <Icon name="table" size={22} />
          </span>
          <div className="min-w-0">
            <p className="text-[15px] font-semibold">這個月的單據之前都寫入過了?</p>
            <p className="mt-0.5 text-[13px] text-[var(--ui-ink-2)]">
              不用再拍,直接下載 {period.year} 年 {period.month} 月的請款表
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenReport}
          disabled={!activeProject?.sheetId}
          className="ui-btn ui-btn-green ui-btn-lg w-full shrink-0 sm:w-auto"
        >
          <Icon name="download" size={18} />
          下載本期請款表
        </button>
      </div>

      <ActionBar
        info={
          blockReason && pending.length > 0 ? (
            <span className="text-[var(--ui-amber-strong)]">{blockReason}</span>
          ) : entryCount > 0 ? (
            <>
              已整理好 <b className="text-[var(--ui-ink)]">{entryCount}</b> 筆請款
              {pending.length > 0 && <>,新加入 {pending.length} 張待辨識</>}
            </>
          ) : pending.length === 0 ? (
            '先加入單據照片'
          ) : (
            <>
              共 <b className="text-[var(--ui-ink)]">{pending.length}</b> 張,會一次整理成多筆請款
            </>
          )
        }
      >
        {entryCount > 0 && (
          <button type="button" onClick={onBackToReview} className="ui-btn ui-btn-lg">
            回到確認
          </button>
        )}
        <button
          type="button"
          onClick={onStart}
          disabled={!canStart}
          className="ui-btn ui-btn-primary ui-btn-lg flex-1 sm:flex-none"
        >
          <Icon name="sparkles" size={18} />
          {pending.length > 0 ? `開始辨識(${pending.length} 張)` : '開始辨識'}
        </button>
      </ActionBar>

      {cameraOpen && (
        <CameraCapture
          onCapture={(file) => onAddFiles([file])}
          onClose={() => setCameraOpen(false)}
          onUnavailable={(reason) => {
            setCameraOpen(false)
            setCameraNote(reason)
            cameraRef.current?.click()
          }}
        />
      )}

      {lightbox !== null && pending[lightbox] && (
        <PhotoLightbox
          files={pending}
          index={lightbox}
          onIndexChange={setLightbox}
          onClose={() => setLightbox(null)}
        />
      )}
    </section>
  )
}
