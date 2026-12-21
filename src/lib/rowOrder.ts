/**
 * 請款資料的排列順序:同一個月內依廠商統編由小到大,同一家再依發票日期、發票號碼。
 * 試算表、各種 Excel 匯出與預覽都用這一份規則,看到的順序才會一致。
 */

type Cell = string | number
type Row = Cell[]

// 總表 / 月份分頁 / 匯出 Excel 共用的欄位位置(見 projectSheet.ts 的 SHEET_HEADERS)
const MONTH = 0
const DATE = 2
const INVOICE_NO = 3
/** 介紹費沒有統編,這欄放的是介紹人身分證字號(英文開頭,會排在統編之後) */
const TAX_ID = 6

/** numeric:既有 Excel 可能把統編存成數字而掉了開頭的 0,用數值比較才不會排錯 */
const collator = new Intl.Collator('en', { numeric: true })

function text(v: Cell | undefined): string {
  return v == null ? '' : String(v).trim()
}

export function compareRows(a: Row, b: Row): number {
  const idA = text(a[TAX_ID])
  const idB = text(b[TAX_ID])
  // 沒有統編的排最後,不要擠在最前面
  if (!idA !== !idB) return idA ? -1 : 1
  return (
    collator.compare(idA, idB) ||
    collator.compare(text(a[DATE]), text(b[DATE])) ||
    collator.compare(text(a[INVOICE_NO]), text(b[INVOICE_NO]))
  )
}

/**
 * 排好之後,每個位置應該放原本的第幾列。
 * 月份之間維持原本出現的先後;同月份的列集中到該月第一次出現的位置,並依統編排序。
 * 指定 months 時只整理這些月份,其他列(包含空白列)的相對順序不變。
 */
function orderedIndexes(rows: Row[], months?: Set<string>): number[] {
  const byMonth = new Map<string, number[]>()
  rows.forEach((r, i) => {
    const month = text(r[MONTH])
    if (!month || (months && !months.has(month))) return
    const bucket = byMonth.get(month) ?? []
    bucket.push(i)
    byMonth.set(month, bucket)
  })

  const out: number[] = []
  const placed = new Set<string>()
  rows.forEach((r, i) => {
    const month = text(r[MONTH])
    const bucket = byMonth.get(month)
    if (!bucket) {
      out.push(i)
    } else if (!placed.has(month)) {
      placed.add(month)
      out.push(...[...bucket].sort((a, b) => compareRows(rows[a], rows[b])))
    }
  })
  return out
}

export function sortRowsWithinMonths<T extends Row>(rows: T[]): T[] {
  return orderedIndexes(rows).map((i) => rows[i])
}

/** 把第 from 列移到第 to 列之後的位置(皆為搬移前的索引,to > from) */
export type RowMove = { from: number; to: number }

/**
 * 把 rows 整理好需要的搬移步驟(依序執行)。
 * 由下往上把每個位置該放的那列「往下搬」到定位,所以永遠不會插入到第一列之前
 * —— 那裡緊鄰凍結的表頭,插入時會不會被算進凍結區並不明確。
 */
export function planRowMoves(rows: Row[], months: Set<string>): RowMove[] {
  const target = orderedIndexes(rows, months)
  const current = rows.map((_, i) => i)
  const moves: RowMove[] = []
  for (let pos = target.length - 1; pos > 0; pos--) {
    const from = current.indexOf(target[pos])
    if (from === pos) continue
    moves.push({ from, to: pos })
    current.splice(from, 1)
    current.splice(pos, 0, target[pos])
  }
  return moves
}
