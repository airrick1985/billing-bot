import { z } from 'zod'

export const invoiceSchema = z.object({
  doc_type: z
    .enum(['invoice', 'referral_fee'])
    .describe(
      '單據類型:一般發票請款填 invoice;介紹費申請單(付給個人的介紹費,無發票)填 referral_fee',
    ),
  invoice_date: z
    .string()
    .describe(
      '發票開立日期,格式 YYYY/MM/DD,民國年轉西元;介紹費填申請單上的日期,若無則填簽約日期',
    ),
  invoice_no: z
    .string()
    .describe('發票號碼,2 英文字母 + 8 數字,不含連字號;介紹費無發票,留空字串'),
  amount_with_tax: z
    .number()
    .int()
    .describe('發票總計(含稅),純整數,無千分位;介紹費填介紹費總額(未扣稅前)'),
  vendor_name: z
    .string()
    .describe('發票賣方公司名稱;介紹費填介紹人姓名(領款人)'),
  vendor_tax_id: z.string().describe('賣方統編 8 碼;介紹費無統編,留空字串'),
  buyer_name: z
    .string()
    .describe(
      '發票上「買受人/買方」欄實際印出或手寫的公司抬頭,照原字抄錄,不要補字、改字或推測;只看統一發票,不要取自報價單/請款單;電子發票證明聯通常只印買方統編而沒有抬頭,沒有或看不清楚就留空字串;介紹費留空字串',
    ),
  buyer_tax_id: z
    .string()
    .describe(
      '發票上「買受人/買方」的統一編號 8 碼數字,照實抄錄;不是賣方(發票專用章)的統編;只看統一發票,沒有填或看不清楚就留空字串,不要推測;介紹費留空字串',
    ),
  vendor_contact: z
    .string()
    .describe('廠商聯絡人姓名(報價單/請款單上的聯絡人、業務或負責人);介紹費填介紹人姓名;無法辨識留空'),
  vendor_phone: z
    .string()
    .describe('廠商連絡電話(市話或手機,含區碼,數字與連字號);介紹費填介紹人連絡電話;無法辨識留空'),
  payee_id_number: z
    .string()
    .describe('介紹費申請單上介紹人的身分證字號(1 英文字母 + 9 數字);非介紹費留空字串'),
  billing_content: z
    .string()
    .describe(
      '報價單或請款單的主要品項摘要,簡短。必須包含期間(例:租期 2026/03/01~2026/04/30、廣告檔期 3 個月)與數量(例:10 座、x2 檔);不要列出尺寸、體積、容量等規格參數。介紹費則寫「介紹費 - 棟別 + 客戶姓名」(例:介紹費 - A5-10F 客戶張郁杰)',
    ),
  billing_category: z
    .string()
    .describe(
      '請款項目分類(會計歸類用,2~5 字的短詞,例:租賃款、廣告款、數位媒體、定點、工程款、介紹費)。使用者訊息若列出「現有請款項目分類」,必須優先從中挑選語意最相符的一項並原字照抄;確實都不相符時才自行命名一個新的短分類。介紹費固定填「介紹費」',
    ),
  quoted_amount: z
    .number()
    .int()
    .describe(
      '報價單/請款單上「實際要付」的金額(純整數),若無則填 0;介紹費填 0。報價單常同時列出原價與優惠價(例:報價金額 120,000、優惠金額/優惠價/折扣後/議價後/實收 80,000):請以發票金額為準去對照,報價單上只要有任何一個金額與發票含稅金額相符,就填那個金額(此例填 80000),不要填原價。報價為未稅金額、加 5% 營業稅後與發票相符時,填含稅後的金額。以上兩種情況都不是金額不符',
    ),
  withholding_tax: z
    .number()
    .int()
    .describe('介紹費:代扣所得稅(通常為 10%),純整數;非介紹費填 0'),
  nhi_premium: z
    .number()
    .int()
    .describe('介紹費:代扣二代健保補充保費(通常為 2.11%),純整數;非介紹費填 0'),
  net_amount: z
    .number()
    .int()
    .describe('介紹費:實領金額(總額 - 代扣所得稅 - 健保補充保費),純整數;非介紹費填 0'),
  notes: z.string().describe('異常說明,無則留空字串'),
})

export type Invoice = z.infer<typeof invoiceSchema>

/**
 * 單張照片的分類結果(分組用)。
 * ★ 與 api/ocr.ts 的 CLASSIFY_FIELDS 是同一份定義的兩個副本,改欄位時兩邊都要改 ★
 */
export const photoMetaSchema = z.object({
  doc_kind: z
    .enum(['invoice', 'quote', 'referral', 'other'])
    .describe(
      '單據種類。invoice:統一發票(三聯式、二聯式、電子發票證明聯、收銀機發票);quote:報價單、請款單、估價單、對帳單、簽收單、合約等廠商出具的請款佐證;referral:介紹費申請單(付給個人的介紹費,有介紹人、身分證字號、代扣稅額等欄位);other:以上皆非(施工照片、存摺封面、名片、無關圖片)。同一份檔案同時有發票與其他單據時填 invoice',
    ),
  has_quote: z
    .enum(['yes', 'no'])
    .describe(
      '這份檔案是發票時,畫面裡是否「同時」拍到另一份報價單/請款單/估價單/對帳單(例如發票釘在請款單上、兩張並排拍)。發票本身的品項明細不算。有填 yes,其他情況一律填 no',
    ),
  vendor_name: z
    .string()
    .describe(
      '開立這份單據、向建案請款的廠商(賣方)完整名稱;介紹費申請單填介紹人(領款人)姓名。發票上的「買受人」是付款的建設公司,不是廠商,不要填。看不出來留空字串',
    ),
  vendor_tax_id: z
    .string()
    .describe('該廠商(賣方)的統一編號 8 碼數字;看不到、或只看得到買受人統編時留空字串'),
  invoice_no: z
    .string()
    .describe('統一發票號碼(2 英文字母 + 8 數字,不含連字號);不是發票或看不到時留空字串'),
  amount: z
    .number()
    .int()
    .describe(
      '這份單據「實際要付」的總金額(含稅),純整數、無千分位;看不出來填 0。報價單/請款單同時列出原價與優惠價(優惠金額、折扣後、議價後、實收)時,取優惠後的金額,不要取原價',
    ),
  doc_date: z
    .string()
    .describe('單據日期,格式 YYYY/MM/DD,民國年轉西元;看不出來留空字串'),
})

export type RawPhotoMeta = z.infer<typeof photoMetaSchema>
