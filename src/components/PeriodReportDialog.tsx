/**
 * 「下載本期請款總表」的預覽對話框。
 *
 * 資料來自 Google Sheet 上該月份已寫入的資料(不是當次 OCR 結果),
 * 所以看到的就是總表上實際有的東西 —— 包含同事先前寫入的批次。
 * 請款項目與附件/合約書/回郵 在 Step ② 就填好並寫進試算表,這裡會直接帶入;
 * 在這裡的修改只影響本次下載的 Excel,不回寫試算表。
 */
import { useEffect, useMemo, useState } from 'react'
import { readMonthBillingRows, type BillingRow } from '../lib/google/billingSheet'
import {
  CATEGORY_OPTIONS,
  exportPeriodReport,
  rocPeriodLabel,
  type PeriodReportRow,
} from '../lib/exportPeriodReport'
import type { BillingPeriod } from '../lib/upload'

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
        // 直接帶入 Step ② 已填、且已寫進試算表的值;這裡改動只影響這次下載,不回寫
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
          category: e?.category ?? '',
          content: r.billingContent,
          amount: r.amount,
          vendor: r.vendorName,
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="nb-card relative flex max-h-[90vh] w-full max-w-5xl flex-col p-6 shadow-[8px_8px_0_0_#111]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-extrabold">
              本期請款總表預覽 — {projectName} {rocPeriodLabel(period)}
            </h3>
            <p className="mt-1 text-xs text-neutral-500">
              資料來自試算表的「{monthName}」內容,已帶入 Step ② 填好的請款項目與勾選欄。
              這裡的修改只影響本次下載的 Excel,不會回寫試算表。
            </p>
          </div>
          <button type="button" onClick={onClose} className="nb-btn h-8 w-8 shrink-0 p-0 text-sm">
            ✕
          </button>
        </div>

        {error && (
          <p className="nb-frame mt-3 bg-[var(--nb-red-soft)] p-3 text-sm font-medium">⚠ {error}</p>
        )}

        {!rows && !error && (
          <div className="py-12 text-center">
            <div className="nb-frame mx-auto h-8 w-8 animate-spin border-t-[var(--nb-yellow)]" />
            <p className="mt-3 text-sm font-bold">讀取「{monthName}」資料中…</p>
          </div>
        )}

        {rows && rows.length === 0 && (
          <div className="nb-frame mt-4 bg-[var(--nb-amber-soft)] p-4 text-sm font-medium">
            「{monthName}」目前沒有任何已寫入的請款資料。請先在 Step ②
            完成辨識並「寫入 Google Sheet」,再回來下載總表。
          </div>
        )}

        {rows && rows.length > 0 && (
          <>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold">
                共 {rows.length} 筆・總計 {total.toLocaleString()} 元
              </span>
              <button
                type="button"
                onClick={() => setAll(!allChecked)}
                className="nb-btn px-3 py-1.5 text-xs"
              >
                {allChecked ? '全部取消勾選' : '三欄全部勾選'}
              </button>
            </div>

            <div className="nb-frame mt-2 min-h-0 flex-1 overflow-auto bg-white">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 bg-[var(--nb-bg)]">
                  <tr className="border-b-2 border-black text-left">
                    <th className="w-10 p-2 font-extrabold">項目</th>
                    <th className="w-28 p-2 font-extrabold">請款項目</th>
                    <th className="p-2 font-extrabold">請款內容</th>
                    <th className="w-24 p-2 text-right font-extrabold">請款金額</th>
                    <th className="w-48 p-2 font-extrabold">請款廠商</th>
                    <th className="w-12 p-2 text-center font-extrabold">附件</th>
                    <th className="w-14 p-2 text-center font-extrabold">合約書</th>
                    <th className="w-12 p-2 text-center font-extrabold">回郵</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const key = rowKey(r)
                    const e = extras[key]
                    return (
                      <tr key={`${key}-${i}`} className="border-b border-neutral-300">
                        <td className="p-2 text-center font-bold">{i + 1}</td>
                        <td className="p-2">
                          <input
                            type="text"
                            list="period-report-categories"
                            value={e?.category ?? ''}
                            onChange={(ev) => patch(key, { category: ev.target.value })}
                            placeholder="例:廣告款"
                            className="nb-input w-full px-1.5 py-1 text-xs"
                          />
                        </td>
                        <td className="p-2">{r.billingContent}</td>
                        <td className="p-2 text-right font-bold tabular-nums">
                          {r.amount.toLocaleString()}
                        </td>
                        <td className="p-2">{r.vendorName}</td>
                        <td className="p-2 text-center">
                          <Check
                            checked={!!e?.attachment}
                            onChange={(v) => patch(key, { attachment: v })}
                          />
                        </td>
                        <td className="p-2 text-center">
                          <Check
                            checked={!!e?.contract}
                            onChange={(v) => patch(key, { contract: v })}
                          />
                        </td>
                        <td className="p-2 text-center">
                          <Check
                            checked={!!e?.returnMail}
                            onChange={(v) => patch(key, { returnMail: v })}
                          />
                        </td>
                      </tr>
                    )
                  })}
                  <tr className="border-t-2 border-black bg-[var(--nb-bg)]">
                    <td colSpan={3} className="p-2 text-center font-extrabold text-red-600">
                      總計
                    </td>
                    <td className="p-2 text-right font-extrabold tabular-nums text-red-600">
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

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="nb-btn px-4 py-2 text-sm">
            取消
          </button>
          <button
            type="button"
            onClick={() => void download()}
            disabled={!rows || rows.length === 0 || downloading}
            className="nb-btn nb-btn-primary px-4 py-2 text-sm"
          >
            {downloading ? '產生中…' : '確認並下載 Excel'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Check({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="h-4 w-4 cursor-pointer accent-[var(--nb-ink)]"
    />
  )
}
