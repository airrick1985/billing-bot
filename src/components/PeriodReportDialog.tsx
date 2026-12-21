/**
 * 「下載本期請款總表」的預覽對話框。
 *
 * 資料來自 Google Sheet 上該月份已寫入的資料(不是當次 OCR 結果),
 * 所以看到的就是總表上實際有的東西 —— 包含同事先前寫入的批次。
 * 請款項目與附件/合約書/回郵 在確認畫面就填好並寫進試算表,這裡會直接帶入;
 * 在這裡的修改只影響本次下載的 Excel,不回寫試算表。
 */
import { useEffect, useMemo, useState } from 'react'
import { readMonthBillingRows, type BillingRow } from '../lib/google/billingSheet'
import {
  CATEGORY_OPTIONS,
  exportPeriodReport,
  rocPeriodLabel,
  toReportRow,
  type PeriodReportRow,
} from '../lib/exportPeriodReport'
import type { BillingPeriod } from '../lib/upload'
import Icon from './Icon'

type Extras = {
  category: string
  attachment: boolean
  contract: boolean
  returnMail: boolean
}

type Props = {
  sheetId: string
  projectName: string
  period: BillingPeriod
  monthName: string
  onClose: () => void
}

/** 同一列的識別:有發票號用發票號,沒有(如介紹費)退回廠商+金額 */
function rowKey(r: BillingRow): string {
  return `${r.invoiceNo}|${r.vendorName}|${r.amount}`
}

export default function PeriodReportDialog({
  sheetId,
  projectName,
  period,
  monthName,
  onClose,
}: Props) {
  const [rows, setRows] = useState<BillingRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [extras, setExtras] = useState<Record<string, Extras>>({})
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    let cancelled = false
    readMonthBillingRows(sheetId, monthName)
      .then((data) => {
        if (cancelled) return
        // 直接帶入確認畫面已填、且已寫進試算表的值;這裡改動只影響這次下載,不回寫
        const init: Record<string, Extras> = {}
        for (const r of data) {
          init[rowKey(r)] = {
            category: r.category,
            attachment: r.attachment,
            contract: r.contract,
            returnMail: r.returnMail,
          }
        }
        setExtras(init)
        setRows(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [sheetId, monthName])

  const total = useMemo(() => (rows ?? []).reduce((s, r) => s + r.amount, 0), [rows])

  const allChecked =
    !!rows &&
    rows.length > 0 &&
    rows.every((r) => {
      const e = extras[rowKey(r)]
      return e?.attachment && e?.contract && e?.returnMail
    })

  const patch = (key: string, p: Partial<Extras>) => {
    setExtras((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] ?? { category: '', attachment: false, contract: false, returnMail: false }),
        ...p,
      },
    }))
  }

  const setAll = (value: boolean) => {
    setExtras((prev) => {
      const next = { ...prev }
      for (const r of rows ?? []) {
        const key = rowKey(r)
        next[key] = {
          ...(prev[key] ?? { category: '', attachment: false, contract: false, returnMail: false }),
          attachment: value,
          contract: value,
          returnMail: value,
        }
      }
      return next
    })
  }

  const download = async () => {
    if (!rows) return
    setDownloading(true)
    setError(null)
    try {
      const out: PeriodReportRow[] = rows.map((r) => {
        const e = extras[rowKey(r)]
        return {
          ...toReportRow(r),
          category: e?.category ?? '',
          attachment: !!e?.attachment,
          contract: !!e?.contract,
          returnMail: !!e?.returnMail,
        }
      })
      await exportPeriodReport(out, projectName, period)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '產生 Excel 失敗')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="ui-anim-fade absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="本期請款表預覽"
        className="ui-dialog relative flex max-h-[92svh] w-full max-w-5xl flex-col"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--ui-sep)] px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-[17px] font-semibold tracking-tight">
              {projectName} · {rocPeriodLabel(period)} 請款表
            </h3>
            <p className="mt-0.5 text-[13px] text-[var(--ui-ink-2)]">
              試算表「{monthName}」目前的內容,依廠商統編排列。在這裡的修改只影響這次下載的 Excel,不會改到試算表。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉"
            className="ui-btn ui-btn-ghost h-8 w-8 shrink-0 rounded-full p-0 text-[var(--ui-ink-2)]"
          >
            <Icon name="xmark" size={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col px-5 py-4">
          {error && (
            <p className="ui-note ui-note-red mb-3 break-words px-3.5 py-2.5 text-[13px]">{error}</p>
          )}

          {!rows && !error && (
            <div className="py-14 text-center">
              <span className="ui-spinner" style={{ width: 28, height: 28 }} />
              <p className="mt-3 text-sm text-[var(--ui-ink-2)]">讀取「{monthName}」資料中…</p>
            </div>
          )}

          {rows && rows.length === 0 && (
            <div className="ui-note ui-note-amber px-4 py-3.5 text-[14px]">
              <p className="font-semibold">「{monthName}」還沒有已寫入的請款資料</p>
              <p className="mt-0.5 opacity-80">
                先拍照上傳這個月的單據,確認並寫入後,就能在這裡下載請款表。
              </p>
            </div>
          )}

          {rows && rows.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] text-[var(--ui-ink-2)]">
                  共 <b className="text-[var(--ui-ink)]">{rows.length}</b> 筆・合計{' '}
                  <b className="tabular-nums text-[var(--ui-ink)]">${total.toLocaleString()}</b>
                </span>
                <button
                  type="button"
                  onClick={() => setAll(!allChecked)}
                  className="ui-btn px-2.5 py-1.5 text-[13px]"
                >
                  {allChecked ? '取消全部勾選' : '附件・合約・回郵全勾'}
                </button>
              </div>

              <div className="ui-frame mt-2.5 min-h-0 flex-1 overflow-auto bg-white">
                <table className="w-full min-w-[860px] border-collapse text-[13px]">
                  <thead className="sticky top-0 z-10 bg-[#f7f7f8] text-left text-[12px] text-[var(--ui-ink-2)]">
                    <tr className="border-b border-[var(--ui-sep)]">
                      <th className="w-10 px-2.5 py-2 text-center font-medium">#</th>
                      <th className="w-32 px-2.5 py-2 font-medium">請款項目</th>
                      <th className="px-2.5 py-2 font-medium">請款內容</th>
                      <th className="w-28 px-2.5 py-2 font-medium">發票號碼</th>
                      <th className="w-24 px-2.5 py-2 text-right font-medium">金額</th>
                      <th className="w-60 px-2.5 py-2 font-medium">廠商・統編・聯絡人・電話</th>
                      <th className="w-12 px-1 py-2 text-center font-medium">附件</th>
                      <th className="w-14 px-1 py-2 text-center font-medium">合約書</th>
                      <th className="w-12 px-1 py-2 text-center font-medium">回郵</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => {
                      const key = rowKey(r)
                      const e = extras[key]
                      return (
                        <tr key={`${key}-${i}`} className="border-b border-[var(--ui-sep)]">
                          <td className="px-2.5 py-2 text-center text-[var(--ui-ink-2)]">{i + 1}</td>
                          <td className="px-2.5 py-1.5">
                            <input
                              type="text"
                              list="period-report-categories"
                              value={e?.category ?? ''}
                              onChange={(ev) => patch(key, { category: ev.target.value })}
                              placeholder="例:廣告款"
                              aria-label={`第 ${i + 1} 筆的請款項目`}
                              className="ui-input w-full px-2 py-1 text-[13px]"
                            />
                          </td>
                          <td className="px-2.5 py-2">{r.billingContent}</td>
                          <td className="px-2.5 py-2 tabular-nums">{r.invoiceNo}</td>
                          <td className="px-2.5 py-2 text-right font-semibold tabular-nums">
                            {r.amount.toLocaleString()}
                          </td>
                          <td className="px-2.5 py-2">
                            {r.vendorName}
                            <span className="block text-[12px] text-[var(--ui-ink-2)] tabular-nums">
                              {[r.taxId, r.contact, r.phone].filter(Boolean).join('・')}
                            </span>
                          </td>
                          <td className="px-1 py-2 text-center">
                            <Check
                              label={`第 ${i + 1} 筆附件`}
                              checked={!!e?.attachment}
                              onChange={(v) => patch(key, { attachment: v })}
                            />
                          </td>
                          <td className="px-1 py-2 text-center">
                            <Check
                              label={`第 ${i + 1} 筆合約書`}
                              checked={!!e?.contract}
                              onChange={(v) => patch(key, { contract: v })}
                            />
                          </td>
                          <td className="px-1 py-2 text-center">
                            <Check
                              label={`第 ${i + 1} 筆回郵`}
                              checked={!!e?.returnMail}
                              onChange={(v) => patch(key, { returnMail: v })}
                            />
                          </td>
                        </tr>
                      )
                    })}
                    <tr className="bg-[#f7f7f8]">
                      <td colSpan={4} className="px-2.5 py-2.5 text-right font-semibold">
                        總計
                      </td>
                      <td className="px-2.5 py-2.5 text-right text-[15px] font-semibold tabular-nums">
                        {total.toLocaleString()}
                      </td>
                      <td colSpan={4} />
                    </tr>
                  </tbody>
                </table>
              </div>

              <datalist id="period-report-categories">
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </>
          )}
        </div>

        <div className="pb-safe flex justify-end gap-2 border-t border-[var(--ui-sep)] px-5 pt-3 sm:pb-3">
          <button type="button" onClick={onClose} className="ui-btn ui-btn-lg flex-1 sm:flex-none">
            取消
          </button>
          <button
            type="button"
            onClick={() => void download()}
            disabled={!rows || rows.length === 0 || downloading}
            className="ui-btn ui-btn-primary ui-btn-lg flex-1 sm:flex-none"
          >
            <Icon name="download" size={18} />
            {downloading ? '產生中…' : '下載 Excel'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="h-[18px] w-[18px] cursor-pointer accent-[var(--ui-accent)]"
    />
  )
}
