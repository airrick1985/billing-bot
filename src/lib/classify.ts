/**
 * 第一階段 AI:逐張照片判斷單據種類,並抽出配對用的關鍵資訊。
 *
 * 使用者只管把照片丟進來,不需要標註哪張是發票、哪張是報價單,也不用先建廠商。
 * 這裡的結果交給 grouping.ts 把照片配成「一筆一筆的請款」,
 * 再由 runOcr.ts 對每一筆做完整欄位抽取。
 */
import { generateObject } from 'ai'
import { getModel } from './aiClient'
import { effectiveOcr } from './effectiveOcr'
import { fileToPart, fileToProxyFile, type FilePart, type ImagePart, type TextPart } from './fileParts'
import type { OcrConfig } from './google/masterSheet'
import { photoMetaSchema, type RawPhotoMeta } from './ocrSchema'
import { classifyViaProxy, isProxyEnabled } from './ocrProxy'
import type { Settings } from './settings'
import type { FileKind, PhotoMeta, VendorFile } from './upload'

export const CLASSIFY_PROMPT = `你是台灣建設公司請款單據的分類助手。
每次給你「一張照片或一份 PDF」,請判斷它是哪一種單據,並抽出用來把同一筆請款的單據配對在一起的關鍵資訊。

doc_kind 判斷:
- "invoice":統一發票(三聯式、二聯式、電子發票證明聯、收銀機發票)
- "quote":報價單、請款單、估價單、對帳單、簽收單、合約等廠商出具的請款佐證
- "referral":介紹費申請單(付給個人的介紹費,有介紹人、身分證字號、代扣所得稅、健保補充保費等欄位)
- "other":以上皆非(施工照片、存摺封面、名片、無關圖片)
同一份檔案同時有發票與其他單據時,填 "invoice"。

has_quote 判斷:發票旁邊或底下「同時」拍到另一份報價單/請款單/估價單/對帳單時填 "yes"(發票本身的品項明細不算),其他情況填 "no"。
同一份檔案同時有發票與其他單據時,金額、廠商、日期都以發票為準。

規則:
- vendor_name 是「開立單據、要向建案請款的廠商(賣方)」;發票上的「買受人」是付款的建設公司,不是廠商
- 介紹費申請單的 vendor_name 填介紹人(領款人)姓名,vendor_tax_id 留空
- 金額為純整數,無千分位、無幣別符號;發票號碼不含 "-"
- 金額取「實際要付」的那個:報價單/請款單同時列出原價與優惠價(優惠金額、折扣後、議價後、實收)時,取優惠後的金額,不要取原價
- 日期格式 YYYY/MM/DD,民國年轉西元
- 看不清楚或沒有的欄位留空字串(金額填 0),不要猜
- 只輸出 JSON,不要 markdown code block`

const KIND_MAP: Record<RawPhotoMeta['doc_kind'], FileKind> = {
  invoice: 'invoice',
  quote: 'quote',
  referral: 'referral',
  other: 'unknown',
}

/** 把模型輸出整理成固定格式,後續比對才不會被空白、連字號、全形字干擾 */
export function normalizeMeta(raw: RawPhotoMeta): PhotoMeta {
  const toHalf = (s: string) =>
    s.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  const taxId = toHalf(raw.vendor_tax_id).replace(/\D/g, '')
  const invoiceNo = toHalf(raw.invoice_no)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
  return {
    kind: KIND_MAP[raw.doc_kind] ?? 'unknown',
    hasQuote: raw.doc_kind === 'invoice' && raw.has_quote === 'yes',
    vendorName: raw.vendor_name.trim(),
    taxId: taxId.length === 8 ? taxId : '',
    invoiceNo: /^[A-Z]{2}\d{8}$/.test(invoiceNo) ? invoiceNo : '',
    amount: Number.isFinite(raw.amount) && raw.amount > 0 ? Math.round(raw.amount) : 0,
    date: raw.doc_date.trim(),
  }
}

/** 分類單張照片;失敗時丟出錯誤,由呼叫端決定是否重試 */
export async function classifyPhoto(
  photo: Pick<VendorFile, 'file' | 'name'>,
  settings: Settings,
  ocrConfig: OcrConfig | null,
  signal?: AbortSignal,
): Promise<PhotoMeta> {
  const target = effectiveOcr(settings, ocrConfig)
  const apiKey = settings.providers[target.provider].apiKey
  const useProxy = isProxyEnabled()

  if (!useProxy && !apiKey.trim()) throw new Error('未設定 API Key')
  if (!target.model.trim()) throw new Error('未選擇模型(請管理者到管理後台儲存全域設定)')

  const hint = '請判斷這份檔案的單據種類,並抽出廠商、統編、發票號碼、金額與日期'

  if (useProxy) {
    const raw = await classifyViaProxy(
      {
        provider: target.provider,
        model: target.model,
        specPrompt: CLASSIFY_PROMPT,
        hint,
        files: [await fileToProxyFile(photo)],
      },
      signal,
    )
    return normalizeMeta(raw)
  }

  const content: (TextPart | ImagePart | FilePart)[] = [
    { type: 'text', text: `${hint}。請依系統規範輸出 JSON。` },
    await fileToPart(photo),
  ]
  const { object } = await generateObject({
    model: getModel(target.provider, apiKey, target.model),
    schema: photoMetaSchema,
    system: CLASSIFY_PROMPT,
    messages: [{ role: 'user', content }],
    abortSignal: signal,
  })
  return normalizeMeta(object)
}
