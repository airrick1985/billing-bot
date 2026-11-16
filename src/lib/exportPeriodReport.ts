/**
 * 本期請款總表(給人看/送簽用的彙總表,與逐欄位的「廠商請款總表」不同)。
 *
 * 版面:
 *   【建案名】每月請款總表  115年8月     ← 民國年,跨欄置中
 *   項目 | 請款項目 | 請款內容 | 請款金額 | 請款廠商 | 附件 | 合約書 | 回郵
 *   ...
 *   總計 |                     | 929,000 |
 *
 * 列印設定:A4 橫式、寬度縮成一頁、每頁重複表頭、頁尾印頁碼。
 *
 * 資料來源是 Google Sheet 上該月份已寫入的資料(不是當次 OCR 結果);
 * 請款項目與三個勾選欄在 Step ② 就填好並寫進試算表,預覽時可再臨時調整。
 *
 * 這份用 ExcelJS 而非專案其他地方用的 SheetJS:社群版 SheetJS 寫檔時不支援
 * 儲存格樣式,而這張表是要印出來送簽的,框線、粗體、置中就是重點。
 */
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
  amount: number
  vendor: string
  attachment: boolean
  contract: boolean
  returnMail: boolean
}

const HEADERS = ['項目', '請款項目', '請款內容', '請款金額', '請款廠商', '附件', '合約書', '回郵']
const COL_WIDTHS = [6, 12, 46, 13, 30, 8, 9, 8]
const CHECK = '✔'
const FONT = '標楷體'
const MONEY_FMT = '#,##0'
/** Excel 的紙張代碼:9 = A4(不指定的話 Excel 會用 Letter) */
const PAPER_A4 = 9
const ROW_HEIGHT = 22
/** 12pt 字換行後每一行大約佔的高度(pt) */
const LINE_HEIGHT = 17

/**
 * 文字在指定欄寬下大約會折成幾行。欄寬單位是「半形字元數」,中文字佔兩格。
 * Excel 存檔時不會自己算列高,固定列高的話換行的內容印出來會被切掉,所以這裡先估好。
 */
function wrappedLines(text: string, colWidth: number): number {
  let units = 0
  for (const ch of text) units += ch.charCodeAt(0) > 0xff ? 2 : 1
  // 欄寬扣掉左右留白
  return Math.max(1, Math.ceil(units / Math.max(1, colWidth - 2)))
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

  // 動態載入:ExcelJS 約 930KB,只有真的要下載這份表時才付這個成本
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('本期請款總表', {
    // 這張表是要印出來送簽的:固定 A4 橫式,寬度縮到一頁內,筆數多時往下自動分頁
    pageSetup: {
      paperSize: PAPER_A4,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
      // 分頁時每一頁都重複標題與表頭
      printTitlesRow: '1:2',
    },
    headerFooter: { oddFooter: '第 &P 頁,共 &N 頁' },
  })
  ws.columns = COL_WIDTHS.map((width) => ({ width }))

  // ---- 標題 ----
  ws.mergeCells(1, 1, 1, HEADERS.length)
  const titleCell = ws.getCell(1, 1)
  titleCell.value = `【${projectName || '本建案'}】每月請款總表  ${periodStr}`
  titleCell.font = { name: FONT, size: 16, bold: true }
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(1).height = 30

  // ---- 表頭 ----
  const headerRow = ws.getRow(2)
  HEADERS.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1)
    cell.value = h
    cell.font = { name: FONT, size: 12, bold: true }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.border = THIN_BORDER
  })
  headerRow.height = 24

  // ---- 資料列 ----
  rows.forEach((r, i) => {
    const row = ws.getRow(3 + i)
    const values: (string | number)[] = [
      i + 1,
      r.category,
      r.content,
      r.amount,
      r.vendor,
      r.attachment ? CHECK : '',
      r.contract ? CHECK : '',
      r.returnMail ? CHECK : '',
    ]
    values.forEach((v, c) => {
      const cell = row.getCell(c + 1)
      cell.value = v
      cell.font = { name: FONT, size: 12 }
      cell.border = THIN_BORDER
      // 金額靠右並套千分位,其餘置中(對齊原始表格的版面)
      if (c === 3) {
        cell.numFmt = MONEY_FMT
        cell.alignment = { horizontal: 'right', vertical: 'middle' }
      } else {
        // 請款內容與廠商名稱可能很長,自動換行才不會在列印時被截掉
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: c === 2 || c === 4 }
      }
    })
    const lines = Math.max(
      wrappedLines(r.content, COL_WIDTHS[2]),
      wrappedLines(r.vendor, COL_WIDTHS[4]),
    )
    row.height = Math.max(ROW_HEIGHT, lines * LINE_HEIGHT + 4)
  })

  // ---- 總計 ----
  const totalRowNo = 3 + rows.length
  const totalRow = ws.getRow(totalRowNo)
  ws.mergeCells(totalRowNo, 1, totalRowNo, 3)
  const totalLabel = ws.getCell(totalRowNo, 1)
  totalLabel.value = '總計'
  totalLabel.font = { name: FONT, size: 12, bold: true, color: { argb: 'FFFF0000' } }
  totalLabel.alignment = { horizontal: 'center', vertical: 'middle' }

  const totalCell = ws.getCell(totalRowNo, 4)
  const total = rows.reduce((sum, r) => sum + r.amount, 0)
  // 用公式而非死值:使用者在 Excel 內增刪列仍會自動重算
  totalCell.value =
    rows.length > 0 ? { formula: `SUM(D3:D${totalRowNo - 1})`, result: total } : total
  totalCell.numFmt = MONEY_FMT
  totalCell.font = { name: FONT, size: 12, bold: true, color: { argb: 'FFFF0000' } }
  totalCell.alignment = { horizontal: 'right', vertical: 'middle' }

  for (let c = 1; c <= HEADERS.length; c++) {
    ws.getCell(totalRowNo, c).border = THIN_BORDER
  }
  totalRow.height = 22

  const buffer = await wb.xlsx.writeBuffer()
  triggerDownload(
    buffer as ArrayBuffer,
    `${projectName || '廠商請款'}-${periodStr}-請款總表.xlsx`,
  )
}
