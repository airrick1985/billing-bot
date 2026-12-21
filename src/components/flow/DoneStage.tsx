/**
 * 第 3 步:寫入完成,下載本期請款表。
 *
 * 寫入成功後使用者只剩一件事要做 —— 拿到報表。所以畫面中央就是那顆下載按鈕,
 * 照片歸檔在背景進行,用一行字交代進度,不擋下載。
 */
import type { DoneInfo, ReportState } from '../../hooks/useBillingFlow'
import Icon from '../Icon'
import AssistantHint from './AssistantHint'

type Props = {
  done: DoneInfo
  report: ReportState
  onDownload: () => void
  onPreview: () => void
  onRestart: () => void
  sheetUrl: string
  folderUrl: string
}

export default function DoneStage({
  done,
  report,
  onDownload,
  onPreview,
  onRestart,
  sheetUrl,
  folderUrl,
}: Props) {
  const { archive } = done
  const downloaded = report.status === 'done'

  return (
    <section className="mx-auto max-w-xl space-y-4">
      <div className="ui-card ui-anim-pop px-6 pb-6 pt-8 text-center">
        <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[var(--ui-green)] text-white shadow-[0_4px_14px_rgba(52,199,89,0.4)]">
          <Icon name="check" size={34} strokeWidth={2.6} />
        </span>
        <h2 className="mt-4 text-[22px] font-semibold tracking-tight">
          已寫入 {done.added} 筆請款
        </h2>
        <p className="mt-1 text-[15px] text-[var(--ui-ink-2)]">
          {done.projectName} · {done.monthName} · 合計{' '}
          <b className="tabular-nums text-[var(--ui-ink)]">${done.totalAmount.toLocaleString()}</b>
        </p>
        {done.skippedDuplicates > 0 && (
          <p className="mt-1 text-[13px] text-[var(--ui-ink-2)]">
            另有 {done.skippedDuplicates} 筆發票號碼已在總表,已跳過
          </p>
        )}

        <button
          type="button"
          onClick={onDownload}
          disabled={report.status === 'working'}
          className={`ui-btn ui-btn-lg mt-6 w-full ${downloaded ? '' : 'ui-btn-primary'}`}
        >
          {report.status === 'working' ? (
            <>
              <span
                className="ui-spinner"
                style={{ width: 18, height: 18, borderTopColor: '#fff', borderColor: 'rgba(255,255,255,.35)' }}
              />
              產生中…
            </>
          ) : (
            <>
              <Icon name="download" size={20} />
              {downloaded ? '再下載一次' : `下載 ${done.monthName} 請款表`}
            </>
          )}
        </button>

        {report.status === 'done' && (
          <p className="mt-2.5 text-[13px] font-medium text-[var(--ui-green-strong)]">
            已下載,共 {report.count} 筆(包含這個月先前寫入的)
          </p>
        )}
        {report.status === 'error' && (
          <p className="ui-note ui-note-red mt-3 px-3 py-2 text-left text-[13px]">
            {report.message}
          </p>
        )}
        {report.status !== 'done' && (
          <p className="mt-2.5 text-[13px] text-[var(--ui-ink-2)]">
            Excel 檔,包含這個月所有已寫入的請款。
            <button type="button" onClick={onPreview} className="ui-link ml-1 cursor-pointer">
              想先預覽、調整再下載
            </button>
          </p>
        )}
      </div>

      {!done.sorted && (
        <p className="ui-note ui-note-amber px-4 py-3 text-[13px]">
          資料已經寫入,只是試算表這次沒有依廠商統編排好,下次寫入時會再整理。下載的請款表不受影響。
        </p>
      )}

      {/* ---- 照片歸檔進度(背景) ---- */}
      <div className="ui-card-sm flex items-center gap-3 px-4 py-3">
        {archive.status === 'running' ? (
          <span className="ui-spinner" />
        ) : archive.status === 'done' && archive.errors.length === 0 ? (
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--ui-green)] text-white">
            <Icon name="check" size={13} strokeWidth={2.6} />
          </span>
        ) : (
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--ui-amber)] text-white">
            <Icon name="warning" size={13} strokeWidth={2} />
          </span>
        )}
        <div className="min-w-0 flex-1 text-[13px]">
          {archive.status === 'running' && (
            <>
              <p className="font-medium">
                正在把照片歸檔到雲端硬碟({archive.done} / {archive.total} 筆)
              </p>
              <p className="text-[var(--ui-ink-2)]">可以先下載請款表,歸檔完成前請不要關閉頁面</p>
            </>
          )}
          {archive.status === 'done' && archive.errors.length === 0 && (
            <p className="font-medium">照片已歸檔到雲端硬碟({archive.uploaded} 張)</p>
          )}
          {archive.status === 'done' && archive.errors.length > 0 && (
            <>
              <p className="font-medium">
                照片歸檔 {archive.uploaded} 張,{archive.errors.length} 張沒有成功
              </p>
              <p className="break-words text-[var(--ui-ink-2)]">
                {archive.errors.slice(0, 2).join(';')}
              </p>
            </>
          )}
          {archive.status === 'failed' && (
            <>
              <p className="font-medium">請款資料已寫入,但照片歸檔沒有成功</p>
              <p className="break-words text-[var(--ui-ink-2)]">{archive.message}</p>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <a
          href={sheetUrl || undefined}
          target="_blank"
          rel="noreferrer"
          aria-disabled={!sheetUrl}
          className={`ui-btn py-2.5 text-[14px] ${sheetUrl ? '' : 'pointer-events-none opacity-40'}`}
        >
          <Icon name="table" size={17} className="text-[var(--ui-green-strong)]" />
          開啟總表
          <Icon name="external" size={12} className="opacity-50" />
        </a>
        <a
          href={folderUrl || undefined}
          target="_blank"
          rel="noreferrer"
          aria-disabled={!folderUrl}
          title={folderUrl ? undefined : '照片歸檔完成後就能開啟'}
          className={`ui-btn py-2.5 text-[14px] ${folderUrl ? '' : 'pointer-events-none opacity-40'}`}
        >
          <Icon name="folder" size={17} className="text-[var(--ui-accent)]" />
          照片資料夾
          <Icon name="external" size={12} className="opacity-50" />
        </a>
      </div>

      <AssistantHint title="這一批完成了。">
        還有別的建案或月份要請款嗎?
        <button type="button" onClick={onRestart} className="ui-link ml-1 cursor-pointer">
          再建立一批
        </button>
      </AssistantHint>
    </section>
  )
}
