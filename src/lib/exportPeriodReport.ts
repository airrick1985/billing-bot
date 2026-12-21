/**
 * 本期請款總表(給人看/送簽用的彙總表,與逐欄位的「廠商請款總表」不同)。
 *
 * 版面:
 *   【建案名】每月請款總表  115年8月     ← 民國年,跨欄置中
 *   項目 | 請款項目 | 請款內容 | 發票號碼 | 請款金額 | 請款廠商 | 廠商統編 | 廠商聯絡人 | 聯絡電話 | 附件 | 合約書 | 回郵
 *   ...
 *   總計                                | 929,000 |
 *
 * 列印設定:A4 橫式、欄寬加總剛好佔滿頁寬(不縮放)、每頁重複表頭、頁尾印頁碼。
 *
 * 資料來源是 Google Sheet 上該月份已寫入的資料(不是當次 OCR 結果);
 * 請款項目與三個勾選欄在 Step ② 就填好並寫進試算表,預覽時可再臨時調整。
 *
 * 這份用 ExcelJS 而非專案其他地方用的 SheetJS:社群版 SheetJS 寫檔時不支援
 * 儲存格樣式,而這張表是要印出來送簽的,框線、粗體、置中就是重點。
 */
import type { BillingRow } from './google/billingSheet'
import type { BillingPeriod } from './upload'

/** 「請款項目」的常用選項,前端以 datalist 提示,仍可自由輸入 */
export const CATEGORY_OPTIONS = [
  '租賃款',
  '廣告款',
  '數位媒體',
  '定點',
  '介紹費',
  '工程款',
  '其他',
] as const

export type PeriodReportRow = {
  category: string
  content: string
  invoiceNo: string
  amount: number
  vendor: string
  /** 介紹費付給個人,沒有統編,試算表這欄放的是身分證字號 */
  taxId: string
  contact: string
  phone: string
  attachment: boolean
  contract: boolean
  returnMail: boolean
}

export function toReportRow(r: BillingRow): PeriodReportRow {
  return {
    category: r.category,
    content: r.billingContent,
    invoiceNo: r.invoiceNo,
    amount: r.amount,
    vendor: r.vendorName,
    taxId: r.taxId,
    contact: r.contact,
    phone: r.phone,
    attachment: r.attachment,
    contract: r.contract,
    returnMail: r.returnMail,
  }
}

const CHECK = '✔'
const FONT = '標楷體'
const FONT_SIZE = 10
const MONEY_FMT = '#,##0'
/** Excel 的紙張代碼:9 = A4(不指定的話 Excel 會用 Letter) */
const PAPER_A4 = 9
const ROW_HEIGHT = 22
/** 內文換行後每一行大約佔的高度(pt) */
const LINE_HEIGHT = 14

/**
 * 欄寬單位換算成像素(96dpi)。活頁簿預設字型是 Calibri 11,一個單位 = 7px;
 * 內文用的標楷體 10pt 則是全形 13.3px、半形 6.7px。
 */
const PX_PER_UNIT = 7
const HALF_CHAR_PX = (FONT_SIZE * 96) / 72 / 2
/** 儲存格左右留白,含一點餘裕(沒裝標楷體的電腦會換成別的字型,字寬略有出入) */
const CELL_PADDING_PX = 9

/**
 * 所有欄寬的總和。A4 橫式寬 11.69 吋,扣掉左右邊界各 0.4 吋剩 10.89 吋 ≈ 149 單位;
 * 取 148,列印時維持 100% 大小又剛好佔滿頁寬(超過的話 Excel 會把整張表縮小)。
 */
const PAGE_UNITS = 148
/** 「請款內容」至少要有的寬度;其他欄太長時由廠商名稱讓出空間(改成換行) */
const MIN_CONTENT_UNITS = 34

type Column = {
  header: string
  value: (r: PeriodReportRow, index: number) => string | number
  /** 欄寬上限;實際寬度依這個月最長的那筆(與欄位名稱)決定。沒有的話佔用剩下的寬度 */
  max?: number
}

const COLUMNS: Column[] = [
  { header: '項目', value: (_, i) => i + 1, max: 6 },
  { header: '請款項目', value: (r) => r.category, max: 12 },
  { header: '請款內容', value: (r) => r.content },
  { header: '發票號碼', value: (r) => r.invoiceNo, max: 13 },
  { header: '請款金額', value: (r) => r.amount, max: 14 },
  { header: '請款廠商', value: (r) => r.vendor, max: 30 },
  { header: '廠商統編', value: (r) => r.taxId, max: 12 },
  // 名字多半三個字,欄位名稱折成兩行才不會白佔寬度
  { header: '廠商\n聯絡人', value: (r) => r.contact, max: 10 },
  { header: '聯絡電話', value: (r) => r.phone, max: 17 },
  { header: '附件', value: (r) => (r.attachment ? CHECK : ''), max: 6 },
  { header: '合約書', value: (r) => (r.contract ? CHECK : ''), max: 8 },
  { header: '回郵', value: (r) => (r.returnMail ? CHECK : ''), max: 6 },
]
const CONTENT = COLUMNS.findIndex((c) => c.max === undefined)
const AMOUNT = COLUMNS.findIndex((c) => c.header === '請款金額')
const VENDOR = COLUMNS.findIndex((c) => c.header === '請款廠商')

function textPx(text: string): number {
  let px = 0
  for (const ch of text) px += ch.charCodeAt(0) > 0xff ? HALF_CHAR_PX * 2 : HALF_CHAR_PX
  return px
}

/** 依這個月的內容分配欄寬:各欄剛好放得下,剩下的全給「請款內容」,總和固定為 PAGE_UNITS */
export function columnWidths(rows: PeriodReportRow[]): number[] {
  const total = rows.reduce((sum, r) => sum + r.amount, 0).toLocaleString('en-US')
  const widths = COLUMNS.map((col, c) => {
    if (col.max === undefined) return 0
    const texts = c === AMOUNT ? [total] : rows.map((r, i) => String(col.value(r, i)))
    const longest = Math.max(...[...col.header.split('\n'), ...texts].map(textPx))
    const width = Math.min(col.max, Math.ceil(((longest + CELL_PADDING_PX) / PX_PER_UNIT) * 2) / 2)
    // 不能剛好是 9:ExcelJS 把 9 當成預設欄寬,不會寫進檔案,Excel 就會套用自己的預設值
    return width === 9 ? 9.5 : width
  })
  const used = widths.reduce((sum, w) => sum + w, 0)
  const lack = Math.max(0, MIN_CONTENT_UNITS - (PAGE_UNITS - used))
  widths[VENDOR] -= lack
  widths[CONTENT] = PAGE_UNITS - used + lack
  return widths
}

/**
 * 文字在指定欄寬下會折成幾行。中文可以在任何字之間換行,連續的英數字(例如日期區間)
 * 則整串移到下一行。Excel 開檔時不會自己調整列高,估少了印出來會被切掉。
 */
export function wrappedLines(text: string, colWidth: number): number {
  const max = colWidth * PX_PER_UNIT - CELL_PADDING_PX
  let lines = 0
  for (const paragraph of text.split('\n')) {
    lines += 1
    let used = 0
    for (const token of paragraph.match(/[\x21-\xff]+|\s+|[^]/gu) ?? []) {
      const px = textPx(token)
      if (used + px <= max) {
        used += px
      } else if (/^\s+$/.test(token)) {
        // 行尾的空白不會自己佔一行
        used = max
      } else {
        if (used > 0) lines += 1
        lines += Math.ceil(px / max) - 1
        used = px % max || max
      }
    }
  }
  return lines
}

/** 115年8月:民國年 = 西元 - 1911 */
export function rocPeriodLabel(p: BillingPeriod): string {
  if (p.year && p.month) return `${p.year - 1911}年${p.month}月`
  return p.raw || '本期'
}

const THIN_BORDER = {
  top: { style: 'thin' as const },
  left: { style: 'thin' as const },
  bottom: { style: 'thin' as const },
  right: { style: 'thin' as const },
}

function triggerDownload(buffer: ArrayBuffer, filename: string): void {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export async function exportPeriodReport(
  rows: PeriodReportRow[],
  projectName: string,
  period: BillingPeriod,
): Promise<void> {
  const periodStr = rocPeriodLabel(period)
  const widths = columnWidths(rows)

  // 動態載入:ExcelJS 約 930KB,只有真的要下載這份表時才付這個成本
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('本期請款總表', {
    // 這張表是要印出來送簽的:固定 A4 橫式,筆數多時往下自動分頁。
    // 欄寬已經配合頁寬,fitToWidth 只是保險(使用者自己加寬欄位時仍維持一頁寬)
    pageSetup: {
      paperSize: PAPER_A4,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      // 內容折成兩行時,一頁剛好放得下 15 筆加總計
      margins: { left: 0.4, right: 0.4, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
      // 分頁時每一頁都重複標題與表頭
      printTitlesRow: '1:2',
    },
    headerFooter: { oddFooter: '第 &P 頁,共 &N 頁' },
  })
  ws.columns = widths.map((width) => ({ width }))

  // ---- 標題 ----
  ws.mergeCells(1, 1, 1, COLUMNS.length)
  const titleCell = ws.getCell(1, 1)
  titleCell.value = `【${projectName || '本建案'}】每月請款總表  ${periodStr}`
  titleCell.font = { name: FONT, size: 16, bold: true }
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(1).height = 26

  // ---- 表頭 ----
  const headerRow = ws.getRow(2)
  COLUMNS.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1)
    cell.value = col.header
    cell.font = { name: FONT, size: FONT_SIZE, bold: true }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.border = THIN_BORDER
  })
  headerRow.height = 30

  // ---- 資料列 ----
  rows.forEach((r, i) => {
    const row = ws.getRow(3 + i)
    let lines = 1
    COLUMNS.forEach((col, c) => {
      const cell = row.getCell(c + 1)
      const value = col.value(r, i)
      cell.value = value
      cell.font = { name: FONT, size: FONT_SIZE }
      cell.border = THIN_BORDER
      // 金額靠右並套千分位,其餘置中(對齊原始表格的版面)
      if (c === AMOUNT) {
        cell.numFmt = MONEY_FMT
        cell.alignment = { horizontal: 'right', vertical: 'middle' }
      } else {
        // 文字可能比欄位長,自動換行才不會在列印時被截掉
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
        lines = Math.max(lines, wrappedLines(String(value), widths[c]))
      }
    })
    row.height = Math.max(ROW_HEIGHT, lines * LINE_HEIGHT + 2)
  })

  // ---- 總計 ----
  const totalRowNo = 3 + rows.length
  const totalRow = ws.getRow(totalRowNo)
  ws.mergeCells(totalRowNo, 1, totalRowNo, AMOUNT)
  const totalLabel = ws.getCell(totalRowNo, 1)
  totalLabel.value = '總計'
  totalLabel.font = { name: FONT, size: FONT_SIZE, bold: true, color: { argb: 'FFFF0000' } }
  totalLabel.alignment = { horizontal: 'center', vertical: 'middle' }

  const totalCell = ws.getCell(totalRowNo, AMOUNT + 1)
  const amountCol = totalCell.address.replace(/\d+$/, '')
  const total = rows.reduce((sum, r) => sum + r.amount, 0)
  // 用公式而非死值:使用者在 Excel 內增刪列仍會自動重算
  totalCell.value =
    rows.length > 0 ? { formula: `SUM(${amountCol}3:${amountCol}${totalRowNo - 1})`, result: total } : total
  totalCell.numFmt = MONEY_FMT
  totalCell.font = { name: FONT, size: FONT_SIZE, bold: true, color: { argb: 'FFFF0000' } }
  totalCell.alignment = { horizontal: 'right', vertical: 'middle' }

  for (let c = 1; c <= COLUMNS.length; c++) {
    ws.getCell(totalRowNo, c).border = THIN_BORDER
  }
  totalRow.height = 22

  const buffer = await wb.xlsx.writeBuffer()
  triggerDownload(
    buffer as ArrayBuffer,
    `${projectName || '廠商請款'}-${periodStr}-請款總表.xlsx`,
  )
}
