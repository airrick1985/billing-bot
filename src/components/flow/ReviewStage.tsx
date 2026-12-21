/**
 * 第 2 步:確認 AI 整理好的請款。
 *
 * 設計重點是「只讓使用者看需要看的」:
 * - 沒問題的請款收合成一行(廠商、項目、金額),有疑問的自動展開並標出哪個欄位
 * - 每筆都附原始照片,點一下放大對照
 * - 照片分錯筆時可以搬到另一筆 / 獨立成一筆 / 刪除,搬完自動重新辨識
 * - 唯一的主要動作「確認並寫入」固定在底部
 */
import { useMemo, useRef, useState } from 'react'
import type { RowChecks } from '../../lib/exportExcel'
import { emptyChecks } from '../../lib/exportExcel'
import { CATEGORY_OPTIONS } from '../../lib/exportPeriodReport'
import type { MoveTarget } from '../../lib/grouping'
import type { Invoice } from '../../lib/ocrSchema'
import type { OcrResult } from '../../lib/runOcr'
import {
  isInvoiceWithQuote,
  type FileKind,
  type VendorFile,
  type VendorGroup,
} from '../../lib/upload'
import {
  isBuyerWarning,
  isDuplicateWarning,
  isReferral,
  validateInvoice,
  type Buyer,
  type FieldWarning,
} from '../../lib/validation'
import Icon from '../Icon'
import Menu from '../Menu'
import { PhotoLightbox, PhotoThumb } from '../PhotoLightbox'
import ActionBar from './ActionBar'
import AssistantHint from './AssistantHint'

type Props = {
  projectName: string
  /** 建案設定的發票買受人;null = 尚未設定,不檢查 */
  buyer: Buyer | null
  monthName: string
  entries: VendorGroup[]
  unassigned: VendorFile[]
  results: Record<string, OcrResult>
  busy: Record<string, true>
  checks: Record<string, RowChecks>
  categories: string[]
  /** 建案有設定試算表才能寫入 */
  canWrite: boolean
  writing: null | 'check' | 'sheet'
  writeError: string | null
  onDismissWriteError: () => void
  onUpdateField: <K extends keyof Invoice>(id: string, field: K, value: Invoice[K]) => void
  onChecks: (id: string, patch: Partial<RowChecks>) => void
  onSetAllChecks: (value: boolean) => void
  onMove: (photoId: string, target: MoveTarget) => void
  onRemoveEntry: (id: string) => void
  onReExtract: (id: string) => void
  onClearUnassigned: () => void
  onRetryUnassigned: () => void
  onAddMore: () => void
  onWrite: () => void
  onReset: () => void
  onExportExcel: () => void
  onMergeFile: (file: File) => void
  /** 備援匯出與附加的結果訊息 */
  notice: string | null
}

const KIND_LABEL: Record<FileKind, string> = {
  invoice: '發票',
  quote: '報價/請款單',
  referral: '介紹費單',
  unknown: '附件',
}

function photoLabel(f: VendorFile): string {
  return isInvoiceWithQuote(f) ? '發票+請款單' : KIND_LABEL[f.kind]
}

const FIELD_LABEL: Partial<Record<FieldWarning['field'], string>> = {
  invoice_date: '日期',
  invoice_no: '發票號碼',
  amount_with_tax: '金額',
  vendor_name: '廠商名稱',
  vendor_tax_id: '廠商統編',
  buyer_name: '買受人抬頭',
  buyer_tax_id: '買受人統編',
  quoted_amount: '報價金額',
  payee_id_number: '身分證字號',
  withholding_tax: '代扣所得稅',
  nhi_premium: '健保補充保費',
  net_amount: '實領金額',
}

type Status = 'busy' | 'pending' | 'error' | 'dup' | 'issue' | 'ok'

function money(n: number): string {
  return `$${n.toLocaleString()}`
}

export default function ReviewStage(props: Props) {
  const {
    projectName,
    buyer,
    monthName,
    entries,
    unassigned,
    results,
    busy,
    checks,
    categories,
    canWrite,
    writing,
    writeError,
  } = props
  const mergeInputRef = useRef<HTMLInputElement>(null)
  /** 使用者手動展開/收合過的才記在這裡,其餘依狀態決定(有疑問的展開) */
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const invoiceNoCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const e of entries) {
      const r = results[e.folderName]
      if (r?.status !== 'success') continue
      const no = r.invoice.invoice_no.trim()
      if (no) counts.set(no, (counts.get(no) ?? 0) + 1)
    }
    return counts
  }, [entries, results])

  const view = entries.map((entry) => {
    const id = entry.folderName
    const result = results[id]
    let status: Status
    let warnings: FieldWarning[] = []
    if (busy[id]) status = 'busy'
    else if (!result) status = 'pending'
    else if (result.status === 'error') status = 'error'
    else {
      const isDup = (invoiceNoCounts.get(result.invoice.invoice_no.trim()) ?? 0) > 1
      warnings = validateInvoice(result.invoice, entry, isDup, buyer)
      status = warnings.some(isDuplicateWarning) ? 'dup' : warnings.length > 0 ? 'issue' : 'ok'
    }
    return { entry, result, status, warnings }
  })

  const okCount = view.filter((v) => v.result?.status === 'success' && v.status !== 'busy').length
  const blockers = view.filter(
    (v) => v.status === 'busy' || v.status === 'pending' || v.status === 'error',
  ).length
  const busyCount = view.filter((v) => v.status === 'busy').length
  const failedCount = view.filter((v) => v.status === 'error' || v.status === 'pending').length
  const issueCount = view.filter((v) => v.status === 'issue' || v.status === 'dup').length
  const buyerIssueCount = view.filter((v) => v.warnings.some(isBuyerWarning)).length
  const buyerUnchecked =
    !buyer &&
    view.some((v) => v.result?.status === 'success' && !isReferral(v.result.invoice))
  const total = view.reduce(
    (sum, v) => sum + (v.result?.status === 'success' ? v.result.invoice.amount_with_tax : 0),
    0,
  )
  const photoCount = entries.reduce((n, e) => n + e.files.length, 0)

  const allChecked =
    entries.length > 0 &&
    entries.every((e) => {
      const c = checks[e.folderName] ?? emptyChecks
      return c.attachment && c.contract && c.returnMail
    })

  const isOpen = (id: string, status: Status) => expanded[id] ?? status !== 'ok'
  const allOpen = view.length > 0 && view.every((v) => isOpen(v.entry.folderName, v.status))
  const setAllOpen = (open: boolean) => {
    setExpanded(Object.fromEntries(entries.map((e) => [e.folderName, open])))
  }

  const canSubmit = canWrite && okCount > 0 && blockers === 0 && !writing

  let hintTitle: string
  if (entries.length === 0) {
    hintTitle = '這批照片我沒有整理出可以請款的單據。'
  } else if (busyCount > 0) {
    hintTitle = `還有 ${busyCount} 筆正在辨識,稍等一下。`
  } else if (failedCount > 0) {
    hintTitle = `有 ${failedCount} 筆我沒有讀成功,請按「重試」,或把它刪掉。`
  } else if (issueCount > 0) {
    hintTitle = `我把 ${photoCount} 張照片整理成 ${entries.length} 筆請款,其中 ${issueCount} 筆想請你看一下。`
  } else {
    hintTitle = `我把 ${photoCount} 張照片整理成 ${entries.length} 筆請款,看起來都沒問題。`
  }

  return (
    <section className="mx-auto max-w-3xl space-y-4">
      <AssistantHint title={hintTitle}>
        {entries.length === 0 ? (
          '可以回上一步補拍發票或請款單,或把下面未歸類的照片指定成一筆請款。'
        ) : failedCount > 0 ? (
          '沒讀成功的那筆已經展開。通常是 AI 服務一時忙碌,按「重試」多半就會好。'
        ) : issueCount > 0 ? (
          <>
            需要注意的請款已經幫你展開,<b className="text-[var(--ui-amber-strong)]">橘色</b>
            的欄位對照一下照片,有錯直接改。都確認後按下方「確認並寫入」。
          </>
        ) : (
          '想檢查就點開任何一筆對照照片;沒問題的話直接按下方「確認並寫入」。'
        )}
      </AssistantHint>

      {/* ---- 摘要與次要工具 ---- */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="text-[13px] text-[var(--ui-ink-2)]">
          <span className="font-semibold text-[var(--ui-ink)]">{projectName}</span>
          <span className="mx-1.5">·</span>
          {monthName}
        </p>
        <div className="flex items-center gap-1.5">
          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => props.onSetAllChecks(!allChecked)}
              className="ui-btn px-2.5 py-1.5 text-[13px]"
              title="每一筆的 附件 / 合約書 / 回郵 一次全部勾選或取消"
            >
              {allChecked ? '取消全部勾選' : '附件・合約・回郵全勾'}
            </button>
          )}
          <Menu
            label="更多動作"
            trigger={<Icon name="more" size={18} />}
            triggerClassName="ui-btn h-8 w-9 p-0"
            items={[
              {
                label: allOpen ? '全部收合' : '全部展開',
                icon: 'chevronDown',
                onSelect: () => setAllOpen(!allOpen),
                disabled: entries.length === 0,
              },
              'separator',
              {
                label: '只下載這批的 Excel',
                icon: 'download',
                onSelect: props.onExportExcel,
                disabled: okCount === 0,
              },
              {
                label: '附加到既有的 Excel…',
                icon: 'doc',
                onSelect: () => mergeInputRef.current?.click(),
                disabled: okCount === 0,
              },
              'separator',
              { label: '全部清空重來', icon: 'trash', onSelect: props.onReset, danger: true },
            ]}
          />
          <input
            ref={mergeInputRef}
            type="file"
            accept=".xlsx"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) props.onMergeFile(file)
            }}
          />
        </div>
      </div>

      {props.notice && (
        <p className="ui-note ui-note-green px-4 py-3 text-[13px]">{props.notice}</p>
      )}

      {buyerUnchecked && (
        <p className="ui-note ui-note-blue px-4 py-3 text-[13px]">
          「{projectName}」還沒有設定發票買受人,所以沒有檢查抬頭與統編。請管理者到「管理後台 →
          建案管理」填寫。
        </p>
      )}

      {unassigned.length > 0 && (
        <UnassignedCard
          photos={unassigned}
          entries={entries}
          results={results}
          onMove={props.onMove}
          onClear={props.onClearUnassigned}
          onRetry={props.onRetryUnassigned}
        />
      )}

      {/* 請款項目的候選:總表既有分類 + 常用預設 */}
      <datalist id="billing-category-options">
        {Array.from(new Set([...categories, ...CATEGORY_OPTIONS])).map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <div className="space-y-3">
        {view.map(({ entry, result, status, warnings }) => (
          <EntryCard
            key={entry.folderName}
            entry={entry}
            result={result}
            status={status}
            warnings={warnings}
            open={isOpen(entry.folderName, status)}
            onToggle={() =>
              setExpanded((prev) => ({
                ...prev,
                [entry.folderName]: !isOpen(entry.folderName, status),
              }))
            }
            others={entries.filter((e) => e.folderName !== entry.folderName)}
            results={results}
            checks={checks[entry.folderName] ?? emptyChecks}
            onChecks={(patch) => props.onChecks(entry.folderName, patch)}
            onUpdate={(field, value) => props.onUpdateField(entry.folderName, field, value)}
            onMove={props.onMove}
            onRemove={() => props.onRemoveEntry(entry.folderName)}
            onReExtract={() => props.onReExtract(entry.folderName)}
          />
        ))}
      </div>

      {entries.length > 0 && (
        <button
          type="button"
          onClick={props.onAddMore}
          className="ui-focusable flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-[rgba(60,60,67,0.25)] py-4 text-[15px] font-medium text-[var(--ui-accent)] transition hover:border-[var(--ui-accent)] hover:bg-[var(--ui-accent-soft)]"
        >
          <Icon name="plus" size={18} />
          還有單據沒拍?繼續補拍
        </button>
      )}

      {writeError && (
        <div className="ui-note ui-note-red flex items-start gap-2.5 px-4 py-3 text-[13px]">
          <Icon name="warning" size={18} className="mt-0.5" />
          <p className="min-w-0 flex-1 break-words">
            <b>沒有寫入成功。</b>
            {writeError}
          </p>
          <button
            type="button"
            onClick={props.onDismissWriteError}
            aria-label="關閉"
            className="cursor-pointer opacity-60 hover:opacity-100"
          >
            <Icon name="xmark" size={16} />
          </button>
        </div>
      )}

      <ActionBar
        info={
          !canWrite ? (
            <span className="text-[var(--ui-amber-strong)]">
              這個建案還沒有設定 Google Sheet,無法寫入
            </span>
          ) : blockers > 0 ? (
            <span className="text-[var(--ui-amber-strong)]">
              {busyCount > 0
                ? `還有 ${busyCount} 筆辨識中…`
                : `還有 ${failedCount} 筆沒有辨識成功,請重試或刪除`}
            </span>
          ) : (
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span>
                共 <b className="text-[var(--ui-ink)]">{okCount}</b> 筆
              </span>
              <span>
                合計{' '}
                <b className="text-[17px] tabular-nums text-[var(--ui-ink)]">{money(total)}</b>
              </span>
              {issueCount > 0 && (
                <span className="text-[var(--ui-amber-strong)]">
                  {issueCount} 筆請再看一下
                  {buyerIssueCount > 0 && `(${buyerIssueCount} 筆買受人不符)`}
                </span>
              )}
            </span>
          )
        }
      >
        <button
          type="button"
          onClick={props.onWrite}
          disabled={!canSubmit}
          className="ui-btn ui-btn-primary ui-btn-lg flex-1 sm:flex-none"
        >
          {writing === 'check' ? (
            '檢查重複發票…'
          ) : writing === 'sheet' ? (
            '寫入試算表…'
          ) : (
            <>
              <Icon name="check" size={18} strokeWidth={2.2} />
              確認並寫入{okCount > 0 ? `(${okCount} 筆)` : ''}
            </>
          )}
        </button>
      </ActionBar>
    </section>
  )
}

/* ------------------------------------------------------------------ */

function StatusIcon({ status }: { status: Status }) {
  if (status === 'busy') {
    return (
      <span className="grid h-7 w-7 shrink-0 place-items-center">
        <span className="ui-spinner" />
      </span>
    )
  }
  const look: Record<Exclude<Status, 'busy'>, { cls: string; icon: 'check' | 'warning' | 'xmark' | 'more' }> = {
    ok: { cls: 'bg-[var(--ui-green)] text-white', icon: 'check' },
    issue: { cls: 'bg-[var(--ui-amber)] text-white', icon: 'warning' },
    dup: { cls: 'bg-[var(--ui-red)] text-white', icon: 'warning' },
    error: { cls: 'bg-[var(--ui-red)] text-white', icon: 'xmark' },
    pending: { cls: 'bg-[var(--ui-fill)] text-[var(--ui-ink-2)]', icon: 'more' },
  }
  const { cls, icon } = look[status]
  return (
    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${cls}`}>
      <Icon name={icon} size={15} strokeWidth={icon === 'check' ? 2.6 : 2} />
    </span>
  )
}

function entryLabel(entry: VendorGroup, results: Record<string, OcrResult>): string {
  const r = results[entry.folderName]
  if (r?.status === 'success') {
    const name = r.invoice.vendor_name.trim() || entry.displayName
    return `${name}(${money(r.invoice.amount_with_tax)})`
  }
  return entry.displayName
}

function EntryCard({
  entry,
  result,
  status,
  warnings,
  open,
  onToggle,
  others,
  results,
  checks,
  onChecks,
  onUpdate,
  onMove,
  onRemove,
  onReExtract,
}: {
  entry: VendorGroup
  result: OcrResult | undefined
  status: Status
  warnings: FieldWarning[]
  open: boolean
  onToggle: () => void
  others: VendorGroup[]
  results: Record<string, OcrResult>
  checks: RowChecks
  onChecks: (patch: Partial<RowChecks>) => void
  onUpdate: <K extends keyof Invoice>(field: K, value: Invoice[K]) => void
  onMove: (photoId: string, target: MoveTarget) => void
  onRemove: () => void
  onReExtract: () => void
}) {
  const [lightbox, setLightbox] = useState<number | null>(null)
  const [adjusting, setAdjusting] = useState(false)

  const invoice = result?.status === 'success' ? result.invoice : null
  const referral = invoice?.doc_type === 'referral_fee'
  const name = invoice?.vendor_name.trim() || entry.displayName
  const invalid = new Set(warnings.map((w) => w.field))

  const subtitle = invoice
    ? [
        invoice.billing_category,
        invoice.invoice_date,
        referral ? '介紹費' : invoice.invoice_no,
      ]
        .filter(Boolean)
        .join(' · ')
    : status === 'busy'
      ? '辨識中…'
      : status === 'error'
        ? '辨識失敗'
        : `${entry.files.length} 張照片,尚未辨識`

  const tone =
    status === 'issue'
      ? 'ring-1 ring-[var(--ui-amber)]'
      : status === 'dup' || status === 'error'
        ? 'ring-1 ring-[var(--ui-red)]'
        : ''

  const confirmRemove = () => {
    if (window.confirm(`確定刪除「${name}」這筆請款?它的 ${entry.files.length} 張照片也會移除。`)) {
      onRemove()
    }
  }

  return (
    <article className={`ui-card overflow-hidden ${tone}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition hover:bg-[var(--ui-fill-2)]"
      >
        <StatusIcon status={status} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[15px] font-semibold">{name}</span>
            {status === 'issue' && (
              <span className="ui-badge ui-badge-amber shrink-0 px-2 py-0.5 text-[11px]">
                {warnings.length} 項要確認
              </span>
            )}
            {status === 'dup' && (
              <span className="ui-badge ui-badge-red shrink-0 px-2 py-0.5 text-[11px]">
                發票重複
              </span>
            )}
          </div>
          <p className="truncate text-[13px] text-[var(--ui-ink-2)]">{subtitle}</p>
        </div>
        {invoice && (
          <span className="shrink-0 text-[17px] font-semibold tabular-nums">
            {money(invoice.amount_with_tax)}
          </span>
        )}
        <Icon
          name="chevronDown"
          size={16}
          className={`text-[var(--ui-ink-3)] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="space-y-4 border-t border-[var(--ui-sep)] px-4 py-4">
          {warnings.length > 0 && (
            <div className="ui-note ui-note-amber px-3.5 py-2.5 text-[13px]">
              <p className="font-semibold">請對照照片確認這 {warnings.length} 件事:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {warnings.map((w, i) => (
                  <li key={`${w.field}-${i}`}>
                    {warningText(w)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {entry.groupNote && (
            <p className="ui-note ui-note-blue px-3.5 py-2.5 text-[13px]">{entry.groupNote}</p>
          )}

          {/* ---- 照片 ---- */}
          <div>
            <div className="flex items-center justify-between">
              <p className="text-[12px] font-medium text-[var(--ui-ink-2)]">
                單據照片({entry.files.length})
              </p>
              <button
                type="button"
                onClick={() => setAdjusting((v) => !v)}
                className="ui-link cursor-pointer text-[13px]"
              >
                {adjusting ? '完成' : '照片分錯筆了?'}
              </button>
            </div>
            <ul className={`mt-1.5 flex gap-2.5 ${adjusting ? 'flex-col' : 'flex-wrap'}`}>
              {entry.files.map((f, i) => (
                <li
                  key={f.relativePath}
                  className={adjusting ? 'flex items-center gap-3' : 'w-[4.5rem]'}
                >
                  <PhotoThumb
                    file={f}
                    onClick={() => setLightbox(i)}
                    className={adjusting ? 'h-14 w-14' : 'h-[4.5rem] w-[4.5rem]'}
                  />
                  {adjusting ? (
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] text-[var(--ui-ink-2)]">
                        AI 判斷:{photoLabel(f)}
                      </p>
                      <MoveSelect
                        placeholder="留在這一筆"
                        others={others}
                        results={results}
                        onMove={(target) => onMove(f.relativePath, target)}
                      />
                    </div>
                  ) : (
                    <p className="mt-1 truncate text-center text-[11px] text-[var(--ui-ink-2)]">
                      {photoLabel(f)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>

          {/* ---- 內容 ---- */}
          {status === 'busy' && (
            <p className="flex items-center gap-2.5 text-[14px] text-[var(--ui-ink-2)]">
              <span className="ui-spinner" />
              正在讀取這筆請款的內容…
            </p>
          )}

          {status === 'pending' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[14px] text-[var(--ui-ink-2)]">這筆還沒有辨識。</p>
              <div className="flex gap-2">
                <button type="button" onClick={confirmRemove} className="ui-btn px-3 py-1.5 text-[13px]">
                  刪除
                </button>
                <button
                  type="button"
                  onClick={onReExtract}
                  className="ui-btn ui-btn-primary px-3 py-1.5 text-[13px]"
                >
                  開始辨識
                </button>
              </div>
            </div>
          )}

          {result?.status === 'error' && status === 'error' && (
            <div className="ui-note ui-note-red px-3.5 py-3 text-[13px]">
              <p className="font-semibold">這筆沒有讀成功</p>
              <p className="mt-0.5 break-words opacity-80">{result.error}</p>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={onReExtract}
                  className="ui-btn ui-btn-primary px-3 py-1.5 text-[13px]"
                >
                  <Icon name="refresh" size={14} />
                  重試
                </button>
                <button type="button" onClick={confirmRemove} className="ui-btn px-3 py-1.5 text-[13px]">
                  刪除這筆
                </button>
              </div>
            </div>
          )}

          {invoice && status !== 'busy' && (
            <>
              <div className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
                <Field
                  className="col-span-2"
                  label={referral ? '介紹人' : '廠商名稱'}
                  value={invoice.vendor_name}
                  onChange={(v) => onUpdate('vendor_name', v)}
                  invalid={invalid.has('vendor_name')}
                />
                <Field
                  label={referral ? '介紹費總額(未扣稅)' : '含稅金額'}
                  value={String(invoice.amount_with_tax)}
                  onChange={(v) => onUpdate('amount_with_tax', toInt(v))}
                  invalid={invalid.has('amount_with_tax')}
                  numeric
                />
                <Field
                  label="請款項目"
                  value={invoice.billing_category}
                  onChange={(v) => onUpdate('billing_category', v)}
                  list="billing-category-options"
                  placeholder="例:廣告款"
                />
                <Field
                  label={referral ? '單據日期' : '發票日期'}
                  value={invoice.invoice_date}
                  onChange={(v) => onUpdate('invoice_date', v)}
                  invalid={invalid.has('invoice_date')}
                  placeholder="YYYY/MM/DD"
                />
                {referral ? (
                  <>
                    <Field
                      label="身分證字號"
                      value={invoice.payee_id_number}
                      onChange={(v) => onUpdate('payee_id_number', v.toUpperCase())}
                      invalid={invalid.has('payee_id_number')}
                      mono
                      placeholder="A123456789"
                    />
                    <Field
                      label="代扣所得稅(10%)"
                      value={String(invoice.withholding_tax)}
                      onChange={(v) => onUpdate('withholding_tax', toInt(v))}
                      invalid={invalid.has('withholding_tax')}
                      numeric
                    />
                    <Field
                      label="健保補充保費(2.11%)"
                      value={String(invoice.nhi_premium)}
                      onChange={(v) => onUpdate('nhi_premium', toInt(v))}
                      invalid={invalid.has('nhi_premium')}
                      numeric
                    />
                    <Field
                      label="實領金額"
                      value={String(invoice.net_amount)}
                      onChange={(v) => onUpdate('net_amount', toInt(v))}
                      invalid={invalid.has('net_amount')}
                      numeric
                    />
                  </>
                ) : (
                  <>
                    <Field
                      label="發票號碼"
                      value={invoice.invoice_no}
                      onChange={(v) => onUpdate('invoice_no', v.toUpperCase())}
                      invalid={invalid.has('invoice_no')}
                      mono
                      placeholder="AB12345678"
                    />
                    <Field
                      label="報價金額"
                      value={String(invoice.quoted_amount)}
                      onChange={(v) => onUpdate('quoted_amount', toInt(v))}
                      invalid={invalid.has('quoted_amount')}
                      numeric
                    />
                    <Field
                      label="廠商統編"
                      value={invoice.vendor_tax_id}
                      onChange={(v) => onUpdate('vendor_tax_id', v)}
                      invalid={invalid.has('vendor_tax_id')}
                      mono
                      placeholder="8 碼"
                    />
                    <Field
                      className="col-span-2"
                      label="買受人抬頭"
                      value={invoice.buyer_name}
                      onChange={(v) => onUpdate('buyer_name', v)}
                      invalid={invalid.has('buyer_name')}
                      placeholder="(發票上沒有讀到)"
                    />
                    <Field
                      className="col-span-2"
                      label="買受人統編"
                      value={invoice.buyer_tax_id}
                      onChange={(v) => onUpdate('buyer_tax_id', v)}
                      invalid={invalid.has('buyer_tax_id')}
                      mono
                      placeholder="(發票上沒有讀到)"
                    />
                  </>
                )}
                <Field
                  className="col-span-2 sm:col-span-4"
                  label="請款內容"
                  value={invoice.billing_content}
                  onChange={(v) => onUpdate('billing_content', v)}
                />
                <Field
                  label="聯絡人"
                  value={invoice.vendor_contact}
                  onChange={(v) => onUpdate('vendor_contact', v)}
                  placeholder="(無)"
                />
                <Field
                  label="連絡電話"
                  value={invoice.vendor_phone}
                  onChange={(v) => onUpdate('vendor_phone', v)}
                  placeholder="(無)"
                />
                <Field
                  className="col-span-2"
                  label="備註"
                  value={invoice.notes}
                  onChange={(v) => onUpdate('notes', v)}
                  placeholder="(無)"
                />
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-[var(--ui-sep)] pt-3">
                <div className="flex items-center gap-1.5" role="group" aria-label="送簽檢附">
                  <span className="mr-0.5 text-[12px] text-[var(--ui-ink-2)]">已附</span>
                  <Chip
                    label="附件"
                    checked={checks.attachment}
                    onChange={(v) => onChecks({ attachment: v })}
                  />
                  <Chip
                    label="合約書"
                    checked={checks.contract}
                    onChange={(v) => onChecks({ contract: v })}
                  />
                  <Chip
                    label="回郵"
                    checked={checks.returnMail}
                    onChange={(v) => onChecks({ returnMail: v })}
                  />
                </div>
                <div className="ml-auto flex items-center gap-1.5">
                  <select
                    value={invoice.doc_type}
                    onChange={(e) => onUpdate('doc_type', e.target.value as Invoice['doc_type'])}
                    className="ui-select py-1.5 pl-2.5 text-[13px]"
                    aria-label="單據類型"
                  >
                    <option value="invoice">一般發票</option>
                    <option value="referral_fee">介紹費</option>
                  </select>
                  <button
                    type="button"
                    onClick={onReExtract}
                    className="ui-btn px-2.5 py-1.5 text-[13px]"
                    title="用同一批照片請 AI 重讀一次(會覆蓋你在這筆的修改)"
                  >
                    <Icon name="refresh" size={14} />
                    重新辨識
                  </button>
                  <button
                    type="button"
                    onClick={confirmRemove}
                    aria-label="刪除這筆請款"
                    title="刪除這筆請款"
                    className="ui-btn h-[34px] w-9 p-0 text-[var(--ui-red-strong)]"
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {lightbox !== null && entry.files[lightbox] && (
        <PhotoLightbox
          files={entry.files}
          index={lightbox}
          onIndexChange={setLightbox}
          onClose={() => setLightbox(null)}
        />
      )}
    </article>
  )
}

/* ------------------------------------------------------------------ */

function UnassignedCard({
  photos,
  entries,
  results,
  onMove,
  onClear,
  onRetry,
}: {
  photos: VendorFile[]
  entries: VendorGroup[]
  results: Record<string, OcrResult>
  onMove: (photoId: string, target: MoveTarget) => void
  onClear: () => void
  onRetry: () => void
}) {
  const [lightbox, setLightbox] = useState<number | null>(null)
  const failed = photos.filter((p) => !p.meta).length

  return (
    <article className="ui-card overflow-hidden ring-1 ring-[var(--ui-amber)]">
      <div className="flex items-start gap-3 px-4 py-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--ui-amber)] text-white">
          <Icon name="warning" size={15} strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">
            有 {photos.length} 張照片我看不出屬於哪一筆
          </p>
          <p className="text-[13px] text-[var(--ui-ink-2)]">
            請幫每一張指定去處。沒有指定的照片不會寫入,也不會歸檔。
          </p>
        </div>
      </div>
      <ul className="divide-y divide-[var(--ui-sep)] border-t border-[var(--ui-sep)]">
        {photos.map((p, i) => (
          <li key={p.relativePath} className="flex items-center gap-3 px-4 py-2.5">
            <PhotoThumb file={p} onClick={() => setLightbox(i)} className="h-14 w-14" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] text-[var(--ui-ink-2)]">
                {p.meta
                  ? `AI 判斷:${photoLabel(p)},但看不到廠商名稱`
                  : `沒有讀成功${p.classifyError ? `:${p.classifyError}` : ''}`}
              </p>
              <MoveSelect
                placeholder="選擇去處…"
                others={entries}
                results={results}
                onMove={(target) => onMove(p.relativePath, target)}
              />
            </div>
          </li>
        ))}
      </ul>
      <div className="flex justify-end gap-2 border-t border-[var(--ui-sep)] px-4 py-2.5">
        {failed > 0 && (
          <button type="button" onClick={onRetry} className="ui-btn px-3 py-1.5 text-[13px]">
            <Icon name="refresh" size={14} />
            重新辨識 {failed} 張
          </button>
        )}
        <button type="button" onClick={onClear} className="ui-btn px-3 py-1.5 text-[13px]">
          全部不用
        </button>
      </div>

      {lightbox !== null && photos[lightbox] && (
        <PhotoLightbox
          files={photos}
          index={lightbox}
          onIndexChange={setLightbox}
          onClose={() => setLightbox(null)}
        />
      )}
    </article>
  )
}

/** 照片去處的下拉:搬到另一筆 / 獨立成一筆 / 刪除。選了就立刻執行 */
function MoveSelect({
  placeholder,
  others,
  results,
  onMove,
}: {
  placeholder: string
  others: VendorGroup[]
  results: Record<string, OcrResult>
  onMove: (target: MoveTarget) => void
}) {
  return (
    <select
      value=""
      onChange={(e) => {
        if (e.target.value) onMove(e.target.value)
      }}
      className="ui-select mt-1 w-full max-w-sm truncate py-1.5 pl-2.5 text-[13px]"
      aria-label="這張照片的去處"
    >
      <option value="">{placeholder}</option>
      {others.length > 0 && (
        <optgroup label="移到另一筆請款">
          {others.map((e) => (
            <option key={e.folderName} value={e.folderName}>
              {entryLabel(e, results)}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label="其他">
        <option value="new">獨立成新的一筆請款</option>
        <option value="remove">刪除這張照片</option>
      </optgroup>
    </select>
  )
}

/** 「欄位:訊息」;訊息本身已經以欄位名稱開頭時不重複(例:發票號碼為空) */
function warningText(w: FieldWarning): string {
  const label = FIELD_LABEL[w.field]
  return !label || w.message.includes(label) ? w.message : `${label}:${w.message}`
}

function toInt(v: string): number {
  const cleaned = v.replace(/[^\d-]/g, '')
  if (cleaned === '' || cleaned === '-') return 0
  const n = parseInt(cleaned, 10)
  return Number.isFinite(n) ? n : 0
}

function Field({
  label,
  value,
  onChange,
  invalid,
  mono,
  numeric,
  placeholder,
  className,
  list,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  invalid?: boolean
  mono?: boolean
  numeric?: boolean
  placeholder?: string
  className?: string
  list?: string
}) {
  return (
    <label className={`block min-w-0 ${className ?? ''}`}>
      <span
        className={`block truncate text-[12px] font-medium ${
          invalid ? 'text-[var(--ui-amber-strong)]' : 'text-[var(--ui-ink-2)]'
        }`}
      >
        {label}
        {invalid && ' ⚠'}
      </span>
      <input
        type="text"
        inputMode={numeric ? 'numeric' : undefined}
        value={value}
        list={list}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`ui-input mt-1 w-full px-2.5 py-1.5 text-[14px] ${invalid ? 'ui-invalid' : ''} ${
          mono ? 'font-mono' : ''
        } ${numeric ? 'tabular-nums' : ''}`}
      />
    </label>
  )
}

function Chip({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      onClick={() => onChange(!checked)}
      className={`ui-focusable inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 text-[13px] font-medium transition ${
        checked
          ? 'bg-[var(--ui-accent)] text-white'
          : 'bg-[var(--ui-fill)] text-[var(--ui-ink)] hover:bg-[rgba(120,120,128,0.2)]'
      }`}
    >
      {checked && <Icon name="check" size={13} strokeWidth={2.6} />}
      {label}
    </button>
  )
}
