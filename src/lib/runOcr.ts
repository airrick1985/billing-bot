import { generateObject } from 'ai'
import { getModel } from './aiClient'
import { effectiveOcr } from './effectiveOcr'
import { fileToPart, fileToProxyFile, type FilePart, type ImagePart, type TextPart } from './fileParts'
import type { OcrConfig } from './google/masterSheet'
import { SHARP_DIMENSION } from './imageCompress'
import { invoiceSchema, type Invoice } from './ocrSchema'
import { isProxyEnabled, runOcrViaProxy } from './ocrProxy'
import type { Settings } from './settings'
import { isInvoiceWithQuote, type FileKind, type VendorFile, type VendorGroup } from './upload'

const KIND_HINT: Record<FileKind, string> = {
  invoice: '發票',
  quote: '報價單/請款單',
  referral: '介紹費申請單',
  unknown: '其他附件',
}

/**
 * 報價金額的判讀規則。放在每次請求的提示裡而不是只寫在 SPEC Prompt,
 * 因為管理者可能存了自訂或舊版的 prompt —— 這條規則不論哪一版都要生效。
 */
const AMOUNT_RULE =
  '金額比對規則(優先於其他說明):報價單/請款單常同時列出原價與優惠價(例:報價金額 120,000、優惠金額 80,000,發票開 80,000),請以發票金額去對照 —— 報價單上只要有任何一個金額(優惠價、折扣後、議價後、實收)與發票含稅金額相符,quoted_amount 就填那個金額,這不是金額不符,notes 不要提;報價為未稅、加 5% 營業稅後與發票相符時,quoted_amount 填含稅後金額,也不算不符。只有報價單上沒有任何金額對得上發票時,才在 notes 註明金額不符'

/**
 * 買受人的抄錄規則,同樣每次都帶。刻意不把建案設定的正確抬頭/統編告訴模型,
 * 免得它照著答案填;對不對由 validation.ts 的 checkBuyer 比對。
 */
const BUYER_RULE =
  '買受人規則(優先於其他說明):buyer_name 與 buyer_tax_id 只能照抄統一發票上「買受人/買方」欄實際看到的字,不要補字、改字或推測,不要取自報價單/請款單,也不要和賣方(發票專用章)的統編搞混;沒有印或看不清楚就留空字串。買受人對不對由系統檢查,notes 不要提買受人'

/** 高解析度的檔案較大,一筆超過這個張數就維持一般尺寸,避免超過 Proxy 的請求上限 */
const SHARP_MAX_FILES = 2

/** OCR 沒抓到的欄位,以總表歷史廠商資訊回填 */
function applyKnownInfo(invoice: Invoice, vendor: VendorGroup): Invoice {
  if (!vendor.known) return invoice
  const filled = { ...invoice }
  if (!filled.vendor_tax_id.trim() && filled.doc_type !== 'referral_fee') {
    filled.vendor_tax_id = vendor.known.taxId
  }
  if (!filled.vendor_contact.trim()) filled.vendor_contact = vendor.known.contact
  if (!filled.vendor_phone.trim()) filled.vendor_phone = vendor.known.phone
  return filled
}

export type OcrResult =
  | { status: 'success'; vendor: VendorGroup; invoice: Invoice }
  | { status: 'error'; vendor: VendorGroup; error: string }

export async function runOcrForVendor(
  vendor: VendorGroup,
  settings: Settings,
  ocrConfig: OcrConfig | null,
  signal?: AbortSignal,
  /** 該建案總表上已存在的請款項目分類,讓 OCR 優先沿用而不是每次自創新詞 */
  knownCategories: string[] = [],
): Promise<OcrResult> {
  // 全域設定(admin 維護)優先,未設定時退回本機 settings
  const target = effectiveOcr(settings, ocrConfig)
  const providerId = target.provider
  const apiKey = settings.providers[providerId].apiKey
  const useProxy = isProxyEnabled()

  if (!useProxy && !apiKey.trim()) {
    return { status: 'error', vendor, error: '未設定 API Key' }
  }
  if (!target.model.trim()) {
    return { status: 'error', vendor, error: '未選擇模型(請管理者到設定頁儲存全域設定)' }
  }
  if (vendor.files.length === 0) {
    return { status: 'error', vendor, error: '尚未上傳任何照片' }
  }

  const displayName =
    vendor.index > 1 ? `${vendor.displayName}(第 ${vendor.index} 筆)` : vendor.displayName

  // 第一階段已逐張分類過,把結果告訴模型,省得它重新猜每張是什麼
  const kinds = vendor.files
    .map(
      (f, i) =>
        `第 ${i + 1} 份${isInvoiceWithQuote(f) ? '同時拍到發票與報價單/請款單,兩份都要讀' : `是${KIND_HINT[f.kind]}`}`,
    )
    .join('、')
  const hintDetail = vendor.hasReferral
    ? `初步分類:${kinds}。含介紹費申請單,應為介紹費(doc_type: referral_fee,無發票)`
    : `初步分類:${kinds}。一般是發票搭配報價單/請款單,也可能是介紹費申請單(無發票),請先判斷 doc_type`
  const categoryHint =
    knownCategories.length > 0
      ? `。現有請款項目分類:${knownCategories.join('、')} —— billing_category 請優先從中挑選最相符的一項並原字照抄,都不相符才自行命名新分類`
      : ''
  const hint = `這是廠商「${displayName}」的同一筆請款資料(共 ${vendor.files.length} 份檔案)。${hintDetail}${categoryHint}。${AMOUNT_RULE}。${BUYER_RULE}`

  const dimensionOf = (f: VendorFile) =>
    isInvoiceWithQuote(f) && vendor.files.length <= SHARP_MAX_FILES ? SHARP_DIMENSION : undefined

  try {
    let invoice: Invoice

    if (useProxy) {
      const files = await Promise.all(vendor.files.map((f) => fileToProxyFile(f, dimensionOf(f))))
      invoice = await runOcrViaProxy(
        {
          provider: providerId,
          model: target.model,
          specPrompt: target.specPrompt,
          hint,
          files,
        },
        signal,
      )
    } else {
      const model = getModel(providerId, apiKey, target.model)
      const parts = await Promise.all(vendor.files.map((f) => fileToPart(f, dimensionOf(f))))
      const userContent: (TextPart | ImagePart | FilePart)[] = [
        { type: 'text', text: `${hint}。請依系統規範抽取 JSON。` },
        ...parts,
      ]
      const { object } = await generateObject({
        model,
        schema: invoiceSchema,
        system: target.specPrompt,
        messages: [{ role: 'user', content: userContent }],
        abortSignal: signal,
      })
      invoice = object
    }

    return { status: 'success', vendor, invoice: applyKnownInfo(invoice, vendor) }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { status: 'error', vendor, error: msg }
  }
}
