/**
 * 把一堆已分類的照片配成「一筆一筆的請款」。
 *
 * 一筆請款 = 同一家廠商的一張發票(或一張介紹費申請單)+ 它的報價單/請款單等佐證。
 * 使用者只管拍,這裡負責:
 *   1. 依統編、廠商名稱把照片歸到同一家廠商
 *   2. 同一家有多張發票時拆成多筆,佐證依金額、拍攝順序配給最可能的那張
 *   3. 看不出是誰的照片放進「未歸類」,交給使用者指定
 *
 * 全部是純函式(不呼叫 AI、不碰網路),判斷不確定的地方會寫在 groupNote,
 * 讓確認畫面提示使用者看一眼。
 */
import type { VendorInfo } from './google/billingSheet'
import { computeKindFlags, type PhotoMeta, type VendorFile, type VendorGroup } from './upload'

const COMPANY_SUFFIX = /(股份有限公司|有限公司|企業社|工作室|事務所|商行|公司)$/

/** 比對用的廠商名稱:去空白與標點、全形轉半形、臺→台、去掉公司型態字尾 */
export function normalizeVendorName(name: string): string {
  return name
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\s/g, '')
    .replace(/[()[\]【】「」『』〈〉<>.,、·・:;\-_/]/g, '')
    .replace(/臺/g, '台')
    .toUpperCase()
    .replace(COMPANY_SUFFIX, '')
}

function namesEqual(a: string, b: string): boolean {
  return a !== '' && a === b
}

/** 寬鬆比對:一方是另一方的片段(例如抬頭只印「安熙智慧」)。太短的片段不算,避免誤配 */
function namesSimilar(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.length >= 3 && long.includes(short)
}

type Cluster = {
  taxIds: Set<string>
  names: Set<string>
  photos: VendorFile[]
}

function hasVendorInfo(meta: PhotoMeta | undefined): meta is PhotoMeta {
  return !!meta && (meta.vendorName.trim() !== '' || meta.taxId !== '')
}

function isPrimaryKind(f: VendorFile): boolean {
  return f.kind === 'invoice' || f.kind === 'referral'
}

/** 兩張照片是否為「同一份主單據」(同一張發票拍了兩次、或同一份介紹費申請單) */
function samePrimaryDoc(a: PhotoMeta, b: PhotoMeta): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'invoice') {
    if (a.invoiceNo && b.invoiceNo) return a.invoiceNo === b.invoiceNo
    return a.amount > 0 && a.amount === b.amount
  }
  return a.amount > 0 && a.amount === b.amount && a.date === b.date
}

function clusterPhotos(photos: VendorFile[], directory: VendorInfo[]): Cluster[] {
  const dirByName = new Map<string, VendorInfo>()
  const dirByTax = new Map<string, VendorInfo>()
  for (const v of directory) {
    const n = normalizeVendorName(v.name)
    if (n) dirByName.set(n, v)
    if (/^\d{8}$/.test(v.taxId)) dirByTax.set(v.taxId, v)
  }

  const clusters: Cluster[] = []
  for (const photo of photos) {
    const meta = photo.meta!
    let name = normalizeVendorName(meta.vendorName)
    // 用歷史廠商補齊缺的那一半:只有名稱就查統編,只有統編就查名稱
    const tax = meta.taxId || dirByName.get(name)?.taxId || ''
    if (!name && tax) name = normalizeVendorName(dirByTax.get(tax)?.name ?? '')

    let hit = clusters.find(
      (c) => (tax !== '' && c.taxIds.has(tax)) || [...c.names].some((n) => namesEqual(n, name)),
    )
    if (!hit) {
      // 名稱只是相似時,兩邊統編明確不同就不合併(不同公司常有相近的名字)
      hit = clusters.find((c) => {
        const taxConflict = tax !== '' && c.taxIds.size > 0 && !c.taxIds.has(tax)
        return !taxConflict && [...c.names].some((n) => namesSimilar(n, name))
      })
    }
    if (!hit) {
      hit = { taxIds: new Set(), names: new Set(), photos: [] }
      clusters.push(hit)
    }
    if (tax) hit.taxIds.add(tax)
    if (name) hit.names.add(name)
    hit.photos.push(photo)
  }

  // 後來的照片可能把兩個原本分開的群接起來(一群只有統編、一群只有名稱),再合併一輪
  let merged = true
  while (merged) {
    merged = false
    outer: for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const a = clusters[i]
        const b = clusters[j]
        const shareTax = [...a.taxIds].some((t) => b.taxIds.has(t))
        const shareName = [...a.names].some((n) => b.names.has(n))
        if (shareTax || shareName) {
          b.taxIds.forEach((t) => a.taxIds.add(t))
          b.names.forEach((n) => a.names.add(n))
          a.photos.push(...b.photos)
          clusters.splice(j, 1)
          merged = true
          break outer
        }
      }
    }
  }
  return clusters
}

/** 顯示用的廠商名稱:發票上的賣方全名最可信,其次是歷史廠商名稱,再其次取最長的名稱 */
function pickDisplayName(photos: VendorFile[], known: VendorInfo | undefined): string {
  const fromInvoice = photos.find((p) => p.kind === 'invoice' && p.meta?.vendorName.trim())
  if (fromInvoice) return fromInvoice.meta!.vendorName.trim()
  // 沒有發票時,總表上的歷史名稱比報價單抬頭的簡稱可靠
  if (known) return known.name
  const names = photos.map((p) => p.meta?.vendorName.trim() ?? '').filter(Boolean)
  if (names.length > 0) return names.reduce((a, b) => (b.length > a.length ? b : a))
  const tax = photos.find((p) => p.meta?.taxId)?.meta?.taxId
  return tax ? `統編 ${tax}` : '未命名廠商'
}

function findKnown(cluster: Cluster, directory: VendorInfo[]): VendorInfo | undefined {
  return (
    directory.find((v) => v.taxId !== '' && cluster.taxIds.has(v.taxId)) ??
    directory.find((v) => cluster.names.has(normalizeVendorName(v.name)))
  )
}

type Draft = { files: VendorFile[]; note: string }

/** 同一家廠商的照片 → 一筆或多筆請款 */
function splitCluster(photos: VendorFile[], order: Map<string, number>): Draft[] {
  const seq = (f: VendorFile) => order.get(f.relativePath) ?? 0
  const sorted = [...photos].sort((a, b) => seq(a) - seq(b))

  // 每張發票 / 介紹費申請單是一筆的「主單據」;同一份拍多張視為同一筆
  const primaries: VendorFile[][] = []
  const secondaries: VendorFile[] = []
  for (const f of sorted) {
    if (!isPrimaryKind(f)) {
      secondaries.push(f)
      continue
    }
    const same = primaries.find((group) => samePrimaryDoc(group[0].meta!, f.meta!))
    if (same) same.push(f)
    else primaries.push([f])
  }

  if (primaries.length <= 1) return [{ files: sorted, note: '' }]

  const drafts: Draft[] = primaries.map((files) => ({ files: [...files], note: '' }))
  for (const f of secondaries) {
    const amount = f.meta?.amount ?? 0
    const byAmount = drafts.filter((d) => amount > 0 && d.files[0].meta!.amount === amount)
    const pool = byAmount.length > 0 ? byAmount : drafts
    const nearest = pool.reduce((best, d) =>
      Math.abs(seq(d.files[0]) - seq(f)) < Math.abs(seq(best.files[0]) - seq(f)) ? d : best,
    )
    nearest.files.push(f)
    if (byAmount.length !== 1) {
      nearest.note = '這家廠商這次有多筆請款,佐證照片是依拍攝順序配對的,請確認照片有沒有放對筆'
    }
  }
  for (const d of drafts) d.files.sort((a, b) => seq(a) - seq(b))
  return drafts
}

function makeEntry(
  id: string,
  files: VendorFile[],
  displayName: string,
  known: VendorInfo | undefined,
  note: string,
): VendorGroup {
  return {
    folderName: id,
    displayName,
    index: 1,
    files,
    ...computeKindFlags(files),
    known: known
      ? { taxId: known.taxId, contact: known.contact, phone: known.phone }
      : undefined,
    autoGrouped: true,
    groupNote: note || undefined,
  }
}

/** 同名廠商依序編號(第 1 筆、第 2 筆…),歸檔資料夾與提示文字會用到 */
export function renumber(entries: VendorGroup[]): VendorGroup[] {
  const seen = new Map<string, number>()
  return entries.map((e) => {
    const key = normalizeVendorName(e.displayName) || e.displayName
    const index = (seen.get(key) ?? 0) + 1
    seen.set(key, index)
    return e.index === index ? e : { ...e, index }
  })
}

function entryKey(entry: VendorGroup): { taxIds: Set<string>; names: Set<string> } {
  const taxIds = new Set<string>()
  const names = new Set<string>()
  const own = normalizeVendorName(entry.displayName)
  if (own) names.add(own)
  if (entry.known?.taxId) taxIds.add(entry.known.taxId)
  for (const f of entry.files) {
    if (f.meta?.taxId) taxIds.add(f.meta.taxId)
    const n = normalizeVendorName(f.meta?.vendorName ?? '')
    if (n) names.add(n)
  }
  return { taxIds, names }
}

function sameVendor(a: VendorGroup, b: VendorGroup): boolean {
  const ka = entryKey(a)
  const kb = entryKey(b)
  if ([...ka.taxIds].some((t) => kb.taxIds.has(t))) return true
  if (ka.taxIds.size > 0 && kb.taxIds.size > 0) {
    // 兩邊都有統編卻不同:只有名稱完全相同才視為同一家(統編多半是其中一張沒拍清楚)
    return [...ka.names].some((n) => kb.names.has(n))
  }
  return [...ka.names].some((n) => [...kb.names].some((m) => namesSimilar(n, m)))
}

export type GroupingPlan = {
  entries: VendorGroup[]
  unassigned: VendorFile[]
  /** 這次新增或內容有變動、需要(重新)抽取欄位的請款 id */
  staleIds: Set<string>
}

/**
 * 把新照片併入目前的請款清單。
 * 第一次呼叫時 existing 為空;之後補拍的照片會優先併入同廠商、且還缺主單據的那筆。
 */
export function planGrouping(
  existing: VendorGroup[],
  existingUnassigned: VendorFile[],
  newPhotos: VendorFile[],
  directory: VendorInfo[],
  makeId: () => string,
): GroupingPlan {
  const order = new Map<string, number>()
  let n = 0
  for (const e of existing) for (const f of e.files) order.set(f.relativePath, n++)
  for (const f of newPhotos) order.set(f.relativePath, n++)

  const usable = newPhotos.filter((p) => hasVendorInfo(p.meta))
  const unassigned = [
    ...existingUnassigned,
    ...newPhotos.filter((p) => !hasVendorInfo(p.meta)),
  ]

  const fresh: VendorGroup[] = []
  for (const cluster of clusterPhotos(usable, directory)) {
    // 整群都只是「其他」照片(沒有任何單據)就不成立一筆請款
    if (cluster.photos.every((p) => p.kind === 'unknown')) {
      unassigned.push(...cluster.photos)
      continue
    }
    const known = findKnown(cluster, directory)
    for (const draft of splitCluster(cluster.photos, order)) {
      fresh.push(makeEntry(makeId(), draft.files, pickDisplayName(draft.files, known), known, draft.note))
    }
  }
  fresh.sort((a, b) => (order.get(a.files[0].relativePath) ?? 0) - (order.get(b.files[0].relativePath) ?? 0))

  const entries = [...existing]
  const staleIds = new Set<string>()
  for (const g of fresh) {
    const gPrimary = g.files.find(isPrimaryKind)
    const targetIdx = entries.findIndex((e) => {
      if (!sameVendor(e, g)) return false
      const ePrimaries = e.files.filter(isPrimaryKind)
      if (!gPrimary || ePrimaries.length === 0) return true
      // 兩邊都有主單據:只有是同一份(重拍)才併入,否則就是另一筆請款
      return ePrimaries.some((p) => samePrimaryDoc(p.meta!, gPrimary.meta!))
    })
    if (targetIdx >= 0) {
      const target = entries[targetIdx]
      const files = [...target.files, ...g.files]
      entries[targetIdx] = { ...target, files, ...computeKindFlags(files) }
      staleIds.add(target.folderName)
    } else {
      entries.push(g)
      staleIds.add(g.folderName)
    }
  }

  // 整批只有一筆請款時,看不出廠商的照片(但有成功分類)幾乎一定是它的附件
  if (entries.length === 1) {
    const attachable = unassigned.filter((p) => p.meta)
    if (attachable.length > 0) {
      const only = entries[0]
      const files = [...only.files, ...attachable]
      entries[0] = {
        ...only,
        files,
        ...computeKindFlags(files),
        groupNote:
          only.groupNote ?? '有照片看不出是哪家廠商,因為這次只有一筆請款,已一併放進來,請確認',
      }
      staleIds.add(only.folderName)
      const kept = unassigned.filter((p) => !p.meta)
      unassigned.length = 0
      unassigned.push(...kept)
    }
  }

  return { entries: renumber(entries), unassigned, staleIds }
}

/** 照片要移去的地方:既有請款的 id、'new'(獨立成新的一筆)、'remove'(刪除) */
export type MoveTarget = string | 'new' | 'remove'

/**
 * 使用者手動調整分組:把一張照片移到另一筆、獨立成新的一筆、或刪除。
 * 來源與目的的請款內容都變了,需要重新抽取(列在 staleIds);被搬空的請款會自動移除。
 */
export function movePhoto(
  entries: VendorGroup[],
  unassigned: VendorFile[],
  photoId: string,
  target: MoveTarget,
  makeId: () => string,
): GroupingPlan & { removedIds: string[] } {
  const staleIds = new Set<string>()
  const removedIds: string[] = []
  let photo: VendorFile | undefined

  let nextEntries: VendorGroup[] = []
  for (const e of entries) {
    const idx = e.files.findIndex((f) => f.relativePath === photoId)
    if (idx < 0) {
      nextEntries.push(e)
      continue
    }
    photo = e.files[idx]
    const files = e.files.filter((_, i) => i !== idx)
    if (files.length === 0) {
      removedIds.push(e.folderName)
    } else {
      nextEntries.push({ ...e, files, ...computeKindFlags(files) })
      staleIds.add(e.folderName)
    }
  }

  let nextUnassigned = unassigned
  if (!photo) {
    photo = unassigned.find((f) => f.relativePath === photoId)
    nextUnassigned = unassigned.filter((f) => f.relativePath !== photoId)
  }
  if (!photo) return { entries, unassigned, staleIds: new Set(), removedIds: [] }

  if (target === 'new') {
    const id = makeId()
    const name = photo.meta?.vendorName.trim() || '未命名廠商'
    nextEntries.push(makeEntry(id, [photo], name, undefined, ''))
    staleIds.add(id)
  } else if (target !== 'remove') {
    const moved = photo
    nextEntries = nextEntries.map((e) => {
      if (e.folderName !== target) return e
      const files = [...e.files, moved]
      return { ...e, files, ...computeKindFlags(files) }
    })
    staleIds.add(target)
  }

  return { entries: renumber(nextEntries), unassigned: nextUnassigned, staleIds, removedIds }
}
