/**
 * 建案試算表的請款資料讀寫:
 * - 廠商目錄:從總表彙整歷史請款廠商(名稱/統編/聯絡人/電話)
 * - 跨月發票號查重
 * - 寫入:append 到總表,月份分頁不存在時自動建立;寫完後同月份依廠商統編排好
 */
import {
  appendValues,
  batchUpdate,
  getSpreadsheetMeta,
  getValues,
  setValues,
  type CellValue,
} from './sheets'
import { parseCheck, SHEET_HEADERS, SUMMARY_TAB } from './projectSheet'
import { compareRows, planRowMoves } from '../rowOrder'

export type VendorInfo = {
  name: string
  taxId: string
  contact: string
  phone: string
  lastPeriod: string
  count: number
}

function str(v: CellValue | undefined): string {
  return v == null ? '' : String(v).trim()
}

/** 從總表彙整歷史廠商;同名多筆時,越晚的列(越新)非空值優先 */
export async function readVendorDirectory(sheetId: string): Promise<VendorInfo[]> {
  const rows = await getValues(sheetId, `${SUMMARY_TAB}!A2:K`)
  const map = new Map<string, VendorInfo>()
  for (const r of rows) {
    const name = str(r[5])
    if (!name) continue
    const cur =
      map.get(name) ?? { name, taxId: '', contact: '', phone: '', lastPeriod: '', count: 0 }
    cur.count += 1
    if (str(r[0])) cur.lastPeriod = str(r[0])
    if (str(r[6])) cur.taxId = str(r[6])
    if (str(r[7])) cur.contact = str(r[7])
    if (str(r[8])) cur.phone = str(r[8])
    map.set(name, cur)
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-TW'))
}

/** 本期請款總表預覽用的單列資料 */
export type BillingRow = {
  invoiceDate: string
  invoiceNo: string
  amount: number
  vendorName: string
  taxId: string
  contact: string
  phone: string
  billingContent: string
  notes: string
  category: string
  attachment: boolean
  contract: boolean
  returnMail: boolean
}

function toRow(r: CellValue[]): BillingRow {
  const raw = str(r[4]).replace(/[,$\s]/g, '')
  const amount = Number(raw)
  return {
    invoiceDate: str(r[2]),
    invoiceNo: str(r[3]),
    amount: Number.isFinite(amount) ? amount : 0,
    vendorName: str(r[5]),
    taxId: str(r[6]),
    contact: str(r[7]),
    phone: str(r[8]),
    billingContent: str(r[9]),
    notes: str(r[10]),
    // 舊資料只有 11 欄,以下四欄讀不到就是空/未勾
    category: str(r[11]),
    attachment: parseCheck(str(r[12])),
    contract: parseCheck(str(r[13])),
    returnMail: parseCheck(str(r[14])),
  }
}

/**
 * 讀取某月份已寫入的請款資料(「下載本期請款總表」的預覽來源),依廠商統編排序。
 * 優先讀月份分頁;分頁不存在時(例如早期資料只寫進總表)退回總表依「請款月份」篩選。
 */
export async function readMonthBillingRows(
  sheetId: string,
  monthName: string,
): Promise<BillingRow[]> {
  const meta = await getSpreadsheetMeta(sheetId)
  if (meta.sheets.some((s) => s.title === monthName)) {
    const rows = await getValues(sheetId, `${monthName}!A2:O`)
    return rows.filter((r) => str(r[5])).sort(compareRows).map(toRow)
  }
  const rows = await getValues(sheetId, `${SUMMARY_TAB}!A2:O`)
  return rows
    .filter((r) => str(r[0]) === monthName && str(r[5]))
    .sort(compareRows)
    .map(toRow)
}

/**
 * 總表上已用過的「請款項目」分類,依出現次數由多到少。
 * 給 OCR 當候選清單,讓它沿用既有分類而不是每次自創新詞。
 */
export async function readCategoryDirectory(sheetId: string): Promise<string[]> {
  const rows = await getValues(sheetId, `${SUMMARY_TAB}!L2:L`)
  const counts = new Map<string, number>()
  for (const r of rows) {
    const c = str(r[0])
    if (c) counts.set(c, (counts.get(c) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)
}

/** 總表既有的發票號碼集合(跨月查重用) */
export async function readExistingInvoiceNos(sheetId: string): Promise<Set<string>> {
  const rows = await getValues(sheetId, `${SUMMARY_TAB}!D2:D`)
  const set = new Set<string>()
  for (const r of rows) {
    const no = str(r[0])
    if (no) set.add(no)
  }
  return set
}

const AUDIT_TAB = '操作紀錄'

/** 寫進隱藏的「操作紀錄」分頁;失敗不拋錯(紀錄不該擋住主流程) */
export async function appendAuditLog(
  sheetId: string,
  entry: { user: string; action: string; detail: string },
): Promise<void> {
  try {
    const meta = await getSpreadsheetMeta(sheetId)
    if (!meta.sheets.some((s) => s.title === AUDIT_TAB)) {
      await batchUpdate(sheetId, [
        {
          addSheet: {
            properties: {
              title: AUDIT_TAB,
              hidden: true,
              gridProperties: { frozenRowCount: 1 },
            },
          },
        },
      ])
      await setValues(sheetId, `${AUDIT_TAB}!A1`, [['時間', '使用者', '動作', '明細']])
    }
    await appendValues(sheetId, `${AUDIT_TAB}!A1`, [
      [new Date().toLocaleString('zh-TW'), entry.user, entry.action, entry.detail],
    ])
  } catch {
    // 紀錄失敗不影響主流程
  }
}

export type AppendResult = {
  added: number
  monthSheetCreated: boolean
  /** 寫入後有沒有排序成功;false 時資料仍已寫入,只是順序沒整理 */
  sorted: boolean
}

/**
 * 把總表與月份分頁裡這些月份的列依廠商統編排好。
 * 用搬移整列而不是讀出來重寫:使用者加的格式、註解與右側自訂欄位會跟著那一列走。
 * 資料這時已經寫入,排序失敗不可拋錯 —— 使用者會以為沒寫成功而重複送出。
 */
async function sortMonths(sheetId: string, months: string[]): Promise<boolean> {
  try {
    const wanted = new Set(months)
    const meta = await getSpreadsheetMeta(sheetId)
    const tabs = meta.sheets.filter((s) => s.title === SUMMARY_TAB || wanted.has(s.title))
    const requests = await Promise.all(
      tabs.map(async (tab) => {
        const rows = await getValues(sheetId, `${tab.title}!A2:O`)
        // rows[0] 是試算表第 2 列,換成從 0 起算的列索引要加 1
        return planRowMoves(rows, wanted).map(({ from, to }) => ({
          moveDimension: {
            source: {
              sheetId: tab.sheetId,
              dimension: 'ROWS',
              startIndex: from + 1,
              endIndex: from + 2,
            },
            // API 的目的地以「搬走之前」的位置計算,放到第 to 列之後就是 to + 1
            destinationIndex: to + 2,
          },
        }))
      }),
    )
    const all = requests.flat()
    if (all.length > 0) await batchUpdate(sheetId, all)
    return true
  } catch {
    return false
  }
}

/** 月份分頁不存在時建立(含表頭);回傳是否新建 */
export async function ensureMonthTab(sheetId: string, monthName: string): Promise<boolean> {
  const meta = await getSpreadsheetMeta(sheetId)
  if (meta.sheets.some((s) => s.title === monthName)) return false
  await batchUpdate(sheetId, [
    {
      addSheet: {
        properties: { title: monthName, gridProperties: { frozenRowCount: 1 } },
      },
    },
  ])
  await setValues(sheetId, `${monthName}!A1`, [[...SHEET_HEADERS]])
  return true
}

/**
 * 補寫表頭。舊試算表建立時只有 11 欄,「請款項目/附件/合約書/回郵」是後來加的,
 * 不補的話那幾欄會沒有標題。重複寫同樣內容是冪等的。
 */
async function ensureHeaders(sheetId: string, tab: string): Promise<void> {
  await setValues(sheetId, `${tab}!A1`, [[...SHEET_HEADERS]])
}

/** 寫入:總表 append + 月份分頁(不存在自動建立)append */
export async function appendBillingRows(
  sheetId: string,
  monthName: string,
  rows: CellValue[][],
): Promise<AppendResult> {
  if (rows.length === 0) return { added: 0, monthSheetCreated: false, sorted: true }

  await ensureHeaders(sheetId, SUMMARY_TAB)
  await appendValues(sheetId, `${SUMMARY_TAB}!A1`, rows)

  let monthSheetCreated = false
  if (monthName && monthName !== SUMMARY_TAB) {
    monthSheetCreated = await ensureMonthTab(sheetId, monthName)
    if (!monthSheetCreated) await ensureHeaders(sheetId, monthName)
    await appendValues(sheetId, `${monthName}!A1`, rows)
  }

  const sorted = await sortMonths(sheetId, [monthName])
  return { added: rows.length, monthSheetCreated, sorted }
}

/** 匯入舊資料:總表 append + 依月份分組寫入各月份分頁 */
export async function importRows(
  sheetId: string,
  rows: CellValue[][],
): Promise<{ added: number; monthsTouched: string[] }> {
  if (rows.length === 0) return { added: 0, monthsTouched: [] }

  await appendValues(sheetId, `${SUMMARY_TAB}!A1`, rows)

  const byMonth = new Map<string, CellValue[][]>()
  for (const r of rows) {
    const month = String(r[0] ?? '').trim()
    if (!month || month === SUMMARY_TAB) continue
    const bucket = byMonth.get(month) ?? []
    bucket.push(r)
    byMonth.set(month, bucket)
  }
  for (const [month, bucket] of byMonth) {
    await ensureMonthTab(sheetId, month)
    await appendValues(sheetId, `${month}!A1`, bucket)
  }

  await sortMonths(sheetId, [...byMonth.keys()])
  return { added: rows.length, monthsTouched: [...byMonth.keys()] }
}
