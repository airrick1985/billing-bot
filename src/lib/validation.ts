import type { Invoice } from './ocrSchema'
import type { VendorGroup } from './upload'

export type WarningKey =
  | keyof Invoice
  | 'missing_invoice'
  | 'missing_quote'

export type FieldWarning = {
  field: WarningKey
  message: string
}

/** 建案設定的發票買受人(發票應該開給誰) */
export type Buyer = {
  name: string
  taxId: string
}

/** 建案有設定買受人才檢查;抬頭與統編都沒填就回傳 null */
export function buyerOf(
  project: { buyerName: string; buyerTaxId: string } | null | undefined,
): Buyer | null {
  const name = project?.buyerName.trim() ?? ''
  const taxId = normalizeTaxId(project?.buyerTaxId ?? '')
  return name || taxId ? { name, taxId } : null
}

/** 全形轉半形後只留數字 */
export function normalizeTaxId(v: string): string {
  return v.normalize('NFKC').replace(/\D/g, '')
}

export function isReferral(invoice: Invoice): boolean {
  return invoice.doc_type === 'referral_fee'
}

export function validateInvoice(
  invoice: Invoice,
  vendor: VendorGroup,
  isDuplicate: boolean,
  buyer: Buyer | null,
): FieldWarning[] {
  const out: FieldWarning[] = []
  const referral = isReferral(invoice)

  if (isDuplicate) {
    out.push({ field: 'invoice_no', message: '發票號碼重複(與其他廠商相同)' })
  }

  if (referral) {
    validateReferral(invoice, out)
  } else {
    if (!invoice.invoice_no) {
      out.push({ field: 'invoice_no', message: '發票號碼為空' })
    } else if (!/^[A-Z]{2}\d{8}$/.test(invoice.invoice_no)) {
      out.push({ field: 'invoice_no', message: '格式不符(應為 2 大寫字母 + 8 數字)' })
    }

    if (invoice.vendor_tax_id && !/^\d{8}$/.test(invoice.vendor_tax_id)) {
      out.push({ field: 'vendor_tax_id', message: '應為 8 碼純數字' })
    } else if (
      vendor.known?.taxId &&
      invoice.vendor_tax_id &&
      vendor.known.taxId !== invoice.vendor_tax_id
    ) {
      out.push({
        field: 'vendor_tax_id',
        message: `與總表歷史紀錄不符(歷史:${vendor.known.taxId})`,
      })
    }

    if (
      invoice.quoted_amount > 0 &&
      invoice.amount_with_tax > 0 &&
      invoice.quoted_amount !== invoice.amount_with_tax &&
      !isPreTaxOf(invoice.quoted_amount, invoice.amount_with_tax)
    ) {
      out.push({
        field: 'quoted_amount',
        message: `報價 ${invoice.quoted_amount.toLocaleString()} ≠ 發票 ${invoice.amount_with_tax.toLocaleString()}`,
      })
    }

    out.push(...checkBuyer(invoice, vendor, buyer))
  }

  if (!invoice.invoice_date) {
    out.push({ field: 'invoice_date', message: referral ? '單據日期為空' : '發票日期為空' })
  } else if (!/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(invoice.invoice_date)) {
    out.push({ field: 'invoice_date', message: '格式不符(YYYY/MM/DD)' })
  }

  if (!invoice.amount_with_tax || invoice.amount_with_tax <= 0) {
    out.push({ field: 'amount_with_tax', message: '金額為 0 或無法辨識' })
  }

  if (!invoice.vendor_name) {
    out.push({ field: 'vendor_name', message: referral ? '介紹人姓名為空' : '賣方名稱為空' })
  } else if (
    // 自動分組的名稱本來就取自同一批照片,比對沒有意義,還會在使用者修正名稱時誤報
    !vendor.autoGrouped &&
    !vendorNameMatches(invoice.vendor_name, vendor.displayName)
  ) {
    out.push({
      field: 'vendor_name',
      message: `與資料夾「${vendor.displayName}」不一致`,
    })
  }

  if (!referral && !vendor.hasReferral && !vendor.hasInvoice) {
    out.push({ field: 'missing_invoice', message: '缺發票照片' })
  }
  if (!referral && !vendor.hasReferral && !vendor.hasQuote) {
    out.push({ field: 'missing_quote', message: '缺報價單/請款單照片' })
  }

  return out
}

/**
 * 發票買受人是否與建案設定一致。只是提醒,不會擋住寫入。
 * - 統編沒讀到也要提醒:沒打統編的發票公司不能報帳
 * - 抬頭沒讀到時,只要有設定統編就以統編為準(電子發票證明聯本來就不印買方抬頭)
 */
export function checkBuyer(
  invoice: Invoice,
  vendor: Pick<VendorGroup, 'hasInvoice'>,
  buyer: Buyer | null,
): FieldWarning[] {
  if (!buyer || isReferral(invoice)) return []
  const out: FieldWarning[] = []
  // 沒有發票照片時已有「缺發票照片」的提醒,不再重複說沒讀到買受人
  const canExpect = vendor.hasInvoice || invoice.invoice_no.trim() !== ''

  if (buyer.taxId) {
    const got = invoice.buyer_tax_id.trim()
    if (!got) {
      if (canExpect) {
        out.push({ field: 'buyer_tax_id', message: `發票上沒有讀到,應為 ${buyer.taxId}` })
      }
    } else if (normalizeTaxId(got) !== buyer.taxId) {
      out.push({
        field: 'buyer_tax_id',
        message: `發票上是 ${got},與建案設定的 ${buyer.taxId} 不一致`,
      })
    }
  }

  if (buyer.name) {
    const got = invoice.buyer_name.trim()
    if (!got) {
      if (canExpect && !buyer.taxId) {
        out.push({ field: 'buyer_name', message: `發票上沒有讀到,應為「${buyer.name}」` })
      }
    } else if (normalizeCompany(got) !== normalizeCompany(buyer.name)) {
      out.push({
        field: 'buyer_name',
        message: `發票上是「${got}」,與建案設定的「${buyer.name}」不一致`,
      })
    }
  }

  return out
}

export function isBuyerWarning(w: FieldWarning): boolean {
  return w.field === 'buyer_name' || w.field === 'buyer_tax_id'
}

/** 抬頭比對只忽略寫法差異(全形半形、空白標點、臺/台、「(股)公司」縮寫),其餘一字不差才算相符 */
function normalizeCompany(v: string): string {
  return v
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/臺/g, '台')
    .replace(/\(股\)(有限)?公司/g, '股份有限公司')
    .replace(/\(有\)公司/g, '有限公司')
    .replace(/[\p{P}\p{S}]/gu, '')
    .toUpperCase()
}

/** 報價是未稅金額、加 5% 營業稅後剛好等於發票金額(容許 1 元進位差)—— 不算不符 */
function isPreTaxOf(quoted: number, invoiced: number): boolean {
  return Math.abs(Math.round(quoted * 1.05) - invoiced) <= 1
}

/** 介紹費專屬檢核:身分證字號格式、代扣所得稅 10%、健保補充保費 2.11%、實領金額算式 */
function validateReferral(invoice: Invoice, out: FieldWarning[]): void {
  const gross = invoice.amount_with_tax

  if (invoice.invoice_no) {
    out.push({ field: 'invoice_no', message: '介紹費不應有發票號碼,請確認單據類型' })
  }

  if (!invoice.payee_id_number) {
    out.push({ field: 'payee_id_number', message: '介紹人身分證字號為空' })
  } else if (!/^[A-Z][12]\d{8}$/.test(invoice.payee_id_number.toUpperCase())) {
    out.push({
      field: 'payee_id_number',
      message: '格式不符(應為 1 英文字母 + 9 數字)',
    })
  }

  if (gross > 0) {
    const expectedTax = Math.round(gross * 0.1)
    if (invoice.withholding_tax > 0 && Math.abs(invoice.withholding_tax - expectedTax) > 1) {
      out.push({
        field: 'withholding_tax',
        message: `與 10% 不符(應約 ${expectedTax.toLocaleString()})`,
      })
    }

    const expectedNhi = Math.round(gross * 0.0211)
    if (invoice.nhi_premium > 0 && Math.abs(invoice.nhi_premium - expectedNhi) > 1) {
      out.push({
        field: 'nhi_premium',
        message: `與 2.11% 不符(應約 ${expectedNhi.toLocaleString()})`,
      })
    }

    if (invoice.net_amount > 0) {
      const expectedNet = gross - invoice.withholding_tax - invoice.nhi_premium
      if (invoice.net_amount !== expectedNet) {
        out.push({
          field: 'net_amount',
          message: `總額 - 代扣 ≠ 實領(應為 ${expectedNet.toLocaleString()})`,
        })
      }
    } else {
      out.push({ field: 'net_amount', message: '實領金額為 0 或無法辨識' })
    }
  }
}

function vendorNameMatches(a: string, b: string): boolean {
  const norm = (s: string) =>
    s
      .replace(/\s+/g, '')
      .replace(/(有限公司|股份有限公司|企業社|工作室|商行|行)$/g, '')
  const na = norm(a)
  const nb = norm(b)
  if (!na || !nb) return true
  return na === nb || na.includes(nb) || nb.includes(na)
}

export function isDuplicateWarning(w: FieldWarning): boolean {
  return w.field === 'invoice_no' && w.message.includes('重複')
}
