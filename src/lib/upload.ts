export type FileKind = 'invoice' | 'quote' | 'referral' | 'unknown'

/**
 * AI 對單張照片的初步判讀:單據種類 + 用來把照片配對成「一筆請款」的關鍵資訊。
 * 使用者不需要手動標註,種類與分組都由這份資料推得。
 */
export type PhotoMeta = {
  kind: FileKind
  /** 發票照片裡同時拍到了報價單/請款單(兩份單據拍在同一張) */
  hasQuote: boolean
  vendorName: string
  taxId: string
  invoiceNo: string
  amount: number
  date: string
}

export type VendorFile = {
  name: string
  /** 批次內唯一的識別(新流程為照片 id) */
  relativePath: string
  size: number
  file: File
  kind: FileKind
  /** AI 分類結果;尚未分類或分類失敗時沒有 */
  meta?: PhotoMeta
  /** 分類失敗的原因(顯示給使用者並可重試) */
  classifyError?: string
}

/** 從建案總表撈到的歷史廠商資訊,用於預填與比對 */
export type KnownVendorInfo = {
  taxId: string
  contact: string
  phone: string
}

export type VendorGroup = {
  folderName: string
  displayName: string
  index: number
  files: VendorFile[]
  hasInvoice: boolean
  hasQuote: boolean
  hasReferral: boolean
  known?: KnownVendorInfo
  /** 由 AI 依照片內容自動分組(名稱不是使用者輸入的) */
  autoGrouped?: boolean
  /** 分組時的不確定之處,提示使用者確認 */
  groupNote?: string
}

export type BillingPeriod = {
  raw: string
  year?: number
  month?: number
}

export type ParsedUpload = {
  rootName: string
  period: BillingPeriod
  vendors: VendorGroup[]
  totalFiles: number
  skippedFiles: number
}

const ACCEPTED_EXT = /\.(jpe?g|png|webp|heic|heif|pdf)$/i

/** 是否為 PDF:優先看 MIME,沒有(某些瀏覽器拖曳時為空)才看副檔名 */
export function isPdfFile(f: Pick<VendorFile, 'file' | 'name'>): boolean {
  return f.file.type === 'application/pdf' || /\.pdf$/i.test(f.name)
}

export function classifyFile(filename: string): FileKind {
  const base = filename.replace(/\.[^.]+$/, '')
  if (/介紹費/.test(base)) return 'referral'
  if (/發票/.test(base)) return 'invoice'
  if (/報價單|請款單|估價單|申請單/.test(base)) return 'quote'
  return 'unknown'
}

export const ACCEPTED_UPLOAD_EXT = ACCEPTED_EXT

/** 發票與報價單/請款單拍在同一張照片裡 */
export function isInvoiceWithQuote(f: Pick<VendorFile, 'kind' | 'meta'>): boolean {
  return f.kind === 'invoice' && !!f.meta?.hasQuote
}

/** 依檔案種類重算 VendorGroup 的 has* 旗標 */
export function computeKindFlags(files: VendorFile[]): {
  hasInvoice: boolean
  hasQuote: boolean
  hasReferral: boolean
} {
  return {
    hasInvoice: files.some((f) => f.kind === 'invoice'),
    hasQuote: files.some((f) => f.kind === 'quote' || isInvoiceWithQuote(f)),
    hasReferral: files.some((f) => f.kind === 'referral'),
  }
}

export function parsePeriod(folderName: string): BillingPeriod {
  const m1 = folderName.match(/^(\d{4})年(\d{1,2})月$/)
  if (m1) return { raw: folderName, year: Number(m1[1]), month: Number(m1[2]) }

  const m2 = folderName.match(/^(\d{2,3})年(\d{1,2})月$/)
  if (m2) return { raw: folderName, year: Number(m2[1]) + 1911, month: Number(m2[2]) }

  const m3 = folderName.match(/^(\d{4})[-/](\d{1,2})$/)
  if (m3) return { raw: folderName, year: Number(m3[1]), month: Number(m3[2]) }

  return { raw: folderName }
}

function parseVendorName(folder: string): { displayName: string; index: number } {
  const m = folder.match(/^(.+?)-(\d+)$/)
  if (m) return { displayName: m[1], index: Number(m[2]) }
  return { displayName: folder, index: 1 }
}

export function parseFileList(files: File[]): ParsedUpload {
  const validFiles = files.filter((f) => {
    if (f.name.startsWith('.')) return false
    return ACCEPTED_EXT.test(f.name)
  })
  const skippedFiles = files.length - validFiles.length

  if (validFiles.length === 0) {
    return {
      rootName: '',
      period: { raw: '' },
      vendors: [],
      totalFiles: 0,
      skippedFiles,
    }
  }

  const firstPath = (validFiles[0].webkitRelativePath || validFiles[0].name).split('/')
  const rootName = firstPath[0]

  const byVendor = new Map<string, File[]>()
  for (const f of validFiles) {
    const parts = (f.webkitRelativePath || f.name).split('/')
    if (parts.length < 3) continue
    const vendor = parts[1]
    const bucket = byVendor.get(vendor) ?? []
    bucket.push(f)
    byVendor.set(vendor, bucket)
  }

  const vendors: VendorGroup[] = []
  for (const [folder, vfiles] of byVendor) {
    const { displayName, index } = parseVendorName(folder)
    const parsed: VendorFile[] = vfiles.map((file) => ({
      name: file.name,
      relativePath: file.webkitRelativePath || file.name,
      size: file.size,
      file,
      kind: classifyFile(file.name),
    }))
    vendors.push({
      folderName: folder,
      displayName,
      index,
      files: parsed,
      hasInvoice: parsed.some((f) => f.kind === 'invoice'),
      hasQuote: parsed.some((f) => f.kind === 'quote'),
      hasReferral: parsed.some((f) => f.kind === 'referral'),
    })
  }

  vendors.sort((a, b) => {
    if (a.displayName !== b.displayName) {
      return a.displayName.localeCompare(b.displayName, 'zh-TW')
    }
    return a.index - b.index
  })

  return {
    rootName,
    period: parsePeriod(rootName),
    vendors,
    totalFiles: validFiles.length,
    skippedFiles,
  }
}

async function readAllEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const all: FileSystemEntry[] = []
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) =>
      reader.readEntries(res, rej),
    )
    if (!batch.length) break
    all.push(...batch)
  }
  return all
}

async function entryToFiles(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) =>
      (entry as FileSystemFileEntry).file(res, rej),
    )
    const relPath = entry.fullPath.replace(/^\//, '')
    Object.defineProperty(file, 'webkitRelativePath', {
      value: relPath,
      configurable: true,
    })
    return [file]
  }
  if (entry.isDirectory) {
    const dirReader = (entry as FileSystemDirectoryEntry).createReader()
    const entries = await readAllEntries(dirReader)
    const nested = await Promise.all(entries.map(entryToFiles))
    return nested.flat()
  }
  return []
}

export async function filesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const items = Array.from(dt.items)
  const entries = items
    .map((item) => item.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e)
  const nested = await Promise.all(entries.map(entryToFiles))
  return nested.flat()
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
