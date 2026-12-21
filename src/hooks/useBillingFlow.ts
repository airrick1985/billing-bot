/**
 * 請款流程的狀態與動作:拍照上傳 → AI 分類分組與辨識 → 確認 → 寫入 → 下載本期請款表。
 *
 * 畫面元件只負責顯示,所有「接下來會發生什麼」都集中在這裡:
 * - pending:剛拍進來、還沒給 AI 看的照片
 * - entries:AI 配好的一筆一筆請款(之後補拍的照片會併進來,不會打掉重練)
 * - unassigned:AI 看不出屬於哪一筆的照片,等使用者指定
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { classifyPhoto } from '../lib/classify'
import {
  buildNewRows,
  emptyChecks,
  type RowChecks,
} from '../lib/exportExcel'
import { exportPeriodReport, type PeriodReportRow } from '../lib/exportPeriodReport'
import type { GoogleUser } from '../lib/google/auth'
import {
  appendAuditLog,
  appendBillingRows,
  readCategoryDirectory,
  readExistingInvoiceNos,
  readMonthBillingRows,
  readVendorDirectory,
  type VendorInfo,
} from '../lib/google/billingSheet'
import { createFolder } from '../lib/google/drive'
import type { OcrConfig, Project } from '../lib/google/masterSheet'
import { movePhoto, planGrouping, type MoveTarget } from '../lib/grouping'
import type { Invoice } from '../lib/ocrSchema'
import { archiveVendorPhotos } from '../lib/photoArchive'
import { createLimiter, isTransientError, RETRY_DELAYS, sleep, withRetry } from '../lib/retry'
import { runOcrForVendor, type OcrResult } from '../lib/runOcr'
import type { Settings } from '../lib/settings'
import {
  ACCEPTED_UPLOAD_EXT,
  type BillingPeriod,
  type ParsedUpload,
  type VendorFile,
  type VendorGroup,
} from '../lib/upload'
import { buyerOf, checkBuyer } from '../lib/validation'

const CLASSIFY_CONCURRENCY = 6
const EXTRACT_CONCURRENCY = 4

export type Stage = 'capture' | 'processing' | 'review' | 'done'

export type Progress = {
  phase: 'prepare' | 'classify' | 'group' | 'extract'
  classify: { done: number; total: number }
  extract: { done: number; total: number }
  /** 分組後找到的請款(廠商名稱),讓使用者在等待時就知道 AI 看懂了什麼 */
  found: string[]
}

export type ArchiveState = {
  status: 'running' | 'done' | 'failed'
  done: number
  total: number
  uploaded: number
  errors: string[]
  message?: string
}

export type DoneInfo = {
  projectName: string
  monthName: string
  added: number
  totalAmount: number
  skippedDuplicates: number
  monthSheetCreated: boolean
  archive: ArchiveState
}

export type ReportState =
  | { status: 'idle' }
  | { status: 'working' }
  | { status: 'done'; count: number }
  | { status: 'error'; message: string }

type SuccessResult = Extract<OcrResult, { status: 'success' }>

type FlowDeps = {
  activeProject: Project | null
  settings: Settings
  ocrConfig: OcrConfig | null
  user: GoogleUser | null
  updateProjectDriveFolder: (projectName: string, folderId: string) => Promise<void>
}

/** useState + 同步更新的 ref:非同步流程(AI、上傳)要讀到最新值,不能靠閉包裡的舊 state */
function useStateRef<T>(initial: T) {
  const [value, setValue] = useState(initial)
  const ref = useRef(initial)
  const set = useCallback((next: T | ((prev: T) => T)) => {
    const resolved =
      typeof next === 'function' ? (next as (prev: T) => T)(ref.current) : next
    ref.current = resolved
    setValue(resolved)
  }, [])
  return [value, set, ref] as const
}

async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]
      await worker(item)
    }
  })
  await Promise.all(lanes)
}

function isAcceptedFile(file: File): boolean {
  if (file.name.startsWith('.')) return false
  return (
    ACCEPTED_UPLOAD_EXT.test(file.name) ||
    file.type.startsWith('image/') ||
    file.type === 'application/pdf'
  )
}

export function periodOf(year: number, month: number): BillingPeriod {
  return { raw: `${year}年${month}月`, year, month }
}

export function useBillingFlow(deps: FlowDeps) {
  // 非同步流程一律讀這份,確保拿到的是最新的建案 / 設定
  const depsRef = useRef(deps)
  useEffect(() => {
    depsRef.current = deps
  })

  const now = new Date()
  const [stage, setStage] = useState<Stage>('capture')
  const [period, setPeriodState] = useState(() => ({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
  }))
  const [pending, setPending, pendingRef] = useStateRef<VendorFile[]>([])
  const [entries, setEntries, entriesRef] = useStateRef<VendorGroup[]>([])
  const [unassigned, setUnassigned, unassignedRef] = useStateRef<VendorFile[]>([])
  const [results, setResults, resultsRef] = useStateRef<Record<string, OcrResult>>({})
  const [busy, setBusy] = useStateRef<Record<string, true>>({})
  const [checks, setChecks, checksRef] = useStateRef<Record<string, RowChecks>>({})
  const [progress, setProgress] = useStateRef<Progress | null>(null)
  const [pipelineError, setPipelineError] = useState<string | null>(null)
  const [skippedNote, setSkippedNote] = useState<string | null>(null)
  const [categories, setCategories] = useState<string[]>([])
  const [writing, setWriting] = useState<null | 'check' | 'sheet'>(null)
  const [writeError, setWriteError] = useState<string | null>(null)
  const [done, setDone] = useStateRef<DoneInfo | null>(null)
  const [report, setReport] = useState<ReportState>({ status: 'idle' })

  const idRef = useRef(0)
  const makeId = useCallback((prefix: string) => `${prefix}${++idRef.current}`, [])
  const abortRef = useRef<AbortController | null>(null)
  const directoryRef = useRef<VendorInfo[]>([])
  const categoriesRef = useRef<string[]>([])
  /** 每筆請款最新一次辨識的序號;較舊的結果回來時直接丟棄 */
  const runTokenRef = useRef<Record<string, number>>({})
  /** 每張照片的分類工作(邊拍邊送);同一張不會送兩次 */
  const classifyTasksRef = useRef(new Map<string, Promise<void>>())
  const classifyAbortRef = useRef(new AbortController())
  const [classifyLimiter] = useState(() => createLimiter(CLASSIFY_CONCURRENCY))

  const monthName = `${period.year}年${period.month}月`

  const setPeriod = useCallback((year: number, month: number) => {
    setPeriodState({ year, month })
    setReport({ status: 'idle' })
  }, [])

  /* ---------- AI:看懂單張照片 ---------- */

  /**
   * 把一張照片送去分類,結果寫回 pending。照片一加入就在背景開始,
   * 使用者還在拍下一張時前面的已經在處理,按「開始辨識」時多半已經看完了。
   * 失敗只記下原因,不打擾使用者;正式開始時會再試一次。
   */
  const ensureClassified = useCallback(
    (photoId: string): Promise<void> => {
      const hit = classifyTasksRef.current.get(photoId)
      if (hit) return hit
      const signal = classifyAbortRef.current.signal
      const task = classifyLimiter(async () => {
        const photo = pendingRef.current.find((p) => p.relativePath === photoId)
        if (!photo || photo.meta || signal.aborted) return
        const { settings, ocrConfig } = depsRef.current
        let patch: Partial<VendorFile>
        try {
          const meta = await withRetry(
            () => classifyPhoto(photo, settings, ocrConfig, signal),
            signal,
          )
          patch = { meta, kind: meta.kind, classifyError: undefined }
        } catch (err) {
          patch = { classifyError: err instanceof Error ? err.message : String(err) }
        }
        if (signal.aborted) return
        setPending((prev) =>
          prev.map((p) => (p.relativePath === photoId ? { ...p, ...patch } : p)),
        )
      })
      // 只記錄「進行中」的工作:結束後移除,失敗的照片之後才有機會重跑
      classifyTasksRef.current.set(photoId, task)
      void task.finally(() => {
        if (classifyTasksRef.current.get(photoId) === task) {
          classifyTasksRef.current.delete(photoId)
        }
      })
      return task
    },
    [classifyLimiter, pendingRef, setPending],
  )

  /** 中止所有進行中的分類,並清掉工作紀錄讓之後可以重跑 */
  const abortClassify = useCallback(() => {
    classifyAbortRef.current.abort()
    classifyAbortRef.current = new AbortController()
    classifyTasksRef.current.clear()
  }, [])

  /* ---------- 照片 ---------- */

  const addFiles = useCallback(
    (files: File[]) => {
      const accepted = files.filter(isAcceptedFile)
      const skipped = files.length - accepted.length
      const seen = new Set(
        pendingRef.current.map((p) => `${p.name}|${p.size}|${p.file.lastModified}`),
      )
      const fresh: VendorFile[] = []
      for (const file of accepted) {
        const key = `${file.name}|${file.size}|${file.lastModified}`
        if (seen.has(key)) continue
        seen.add(key)
        fresh.push({
          name: file.name,
          relativePath: makeId('p'),
          size: file.size,
          file,
          kind: 'unknown',
        })
      }
      if (fresh.length > 0) {
        setPending((prev) => [...prev, ...fresh])
        for (const p of fresh) void ensureClassified(p.relativePath)
      }
      setSkippedNote(
        skipped > 0 ? `已略過 ${skipped} 個不支援的檔案(支援照片與 PDF)` : null,
      )
      setPipelineError(null)
    },
    [ensureClassified, makeId, pendingRef, setPending],
  )

  const removePending = useCallback(
    (photoId: string) => {
      setPending((prev) => prev.filter((p) => p.relativePath !== photoId))
    },
    [setPending],
  )

  /* ---------- AI:辨識單筆 ---------- */

  const extract = useCallback(
    async (ids: string[], signal?: AbortSignal, onEach?: (entry: VendorGroup) => void) => {
      const tokens = new Map<string, number>()
      for (const id of ids) {
        const token = (runTokenRef.current[id] ?? 0) + 1
        runTokenRef.current[id] = token
        tokens.set(id, token)
      }
      setBusy((prev) => {
        const next = { ...prev }
        for (const id of ids) next[id] = true
        return next
      })

      await runPool(ids, EXTRACT_CONCURRENCY, async (id) => {
        const entry = entriesRef.current.find((e) => e.folderName === id)
        const isLatest = () => runTokenRef.current[id] === tokens.get(id)
        if (entry && !signal?.aborted) {
          const { settings, ocrConfig } = depsRef.current
          let result = await runOcrForVendor(
            entry,
            settings,
            ocrConfig,
            signal,
            categoriesRef.current,
          )
          // 多筆並行時偶爾撞到限流或服務過載,等一下自動再試
          for (const delay of RETRY_DELAYS) {
            if (result.status !== 'error' || !isTransientError(result.error)) break
            if (signal?.aborted || !isLatest()) break
            await sleep(delay, signal)
            if (signal?.aborted) break
            result = await runOcrForVendor(
              entry,
              settings,
              ocrConfig,
              signal,
              categoriesRef.current,
            )
          }
          // 期間照片又被搬動(有更新的一輪在跑)或使用者按了取消,這份結果就不採用
          if (isLatest() && !signal?.aborted) {
            setResults((prev) => ({ ...prev, [id]: result }))
          }
          onEach?.(entry)
        }
        if (isLatest()) {
          setBusy((prev) => {
            const next = { ...prev }
            delete next[id]
            return next
          })
        }
      })
    },
    [entriesRef, setBusy, setResults],
  )

  /* ---------- AI:整條流程 ---------- */

  const start = useCallback(async () => {
    const { activeProject } = depsRef.current
    const batch = pendingRef.current
    if (batch.length === 0) {
      if (entriesRef.current.length > 0) setStage('review')
      return
    }

    const abort = new AbortController()
    abortRef.current = abort
    const returnTo: Stage = entriesRef.current.length > 0 ? 'review' : 'capture'
    setPipelineError(null)
    setSkippedNote(null)
    setStage('processing')
    setProgress({
      phase: 'prepare',
      classify: { done: batch.filter((p) => p.meta).length, total: batch.length },
      extract: { done: 0, total: 0 },
      found: [],
    })

    // 歷史廠商(補統編、聯絡人)與既有請款項目分類;讀不到不擋流程
    const sheetId = activeProject?.sheetId ?? ''
    if (sheetId) {
      const [directory, cats] = await Promise.all([
        readVendorDirectory(sheetId).catch(() => directoryRef.current),
        readCategoryDirectory(sheetId).catch(() => categoriesRef.current),
      ])
      directoryRef.current = directory
      categoriesRef.current = cats
      setCategories(cats)
    }
    if (abort.signal.aborted) return

    // ① 逐張看懂照片。多數在拍照當下就已經在背景處理了,這裡等還沒好的,並重試先前失敗的
    setProgress((p) => p && { ...p, phase: 'classify' })
    const ids = batch.map((p) => p.relativePath)
    const countDone = () =>
      pendingRef.current.filter((p) => ids.includes(p.relativePath) && p.meta).length
    setProgress((p) => p && { ...p, classify: { done: countDone(), total: ids.length } })
    await Promise.all(
      ids.map(async (id) => {
        const photo = pendingRef.current.find((p) => p.relativePath === id)
        if (!photo || photo.meta) return
        await ensureClassified(id)
        if (abort.signal.aborted) return
        setProgress((p) => p && { ...p, classify: { done: countDone(), total: ids.length } })
      }),
    )
    if (abort.signal.aborted) return

    const classified = pendingRef.current.filter((p) => ids.includes(p.relativePath))
    if (classified.length > 0 && classified.every((p) => !p.meta)) {
      // 一張都沒成功:多半是金鑰、模型或網路問題,留在原地讓使用者處理後重試
      const firstError = classified.find((p) => p.classifyError)?.classifyError
      setPending((prev) => prev.map((p) => ({ ...p, classifyError: undefined })))
      setPipelineError(firstError || '辨識失敗,請稍後再試')
      setProgress(null)
      setStage(returnTo)
      return
    }

    // ② 依廠商配成一筆一筆的請款
    setProgress((p) => p && { ...p, phase: 'group' })
    const plan = planGrouping(
      entriesRef.current,
      unassignedRef.current,
      classified,
      directoryRef.current,
      () => makeId('e'),
    )
    setEntries(plan.entries)
    setUnassigned(plan.unassigned)
    setPending((prev) =>
      prev.filter((p) => !classified.some((c) => c.relativePath === p.relativePath)),
    )

    // ③ 逐筆抽取請款欄位
    const targets = plan.entries
      .filter((e) => plan.staleIds.has(e.folderName))
      .map((e) => e.folderName)
    setProgress(
      (p) =>
        p && {
          ...p,
          phase: 'extract',
          extract: { done: 0, total: targets.length },
          found: plan.entries
            .filter((e) => plan.staleIds.has(e.folderName))
            .map((e) => e.displayName),
        },
    )
    await extract(targets, abort.signal, () => {
      setProgress((p) => p && { ...p, extract: { ...p.extract, done: p.extract.done + 1 } })
    })

    abortRef.current = null
    setProgress(null)
    setStage('review')
  }, [
    ensureClassified,
    entriesRef,
    extract,
    makeId,
    pendingRef,
    setEntries,
    setPending,
    setProgress,
    setUnassigned,
    unassignedRef,
  ])

  /** 取消進行中的辨識。已分好組就留在確認畫面(未完成的可逐筆重試),否則回到拍照 */
  const cancel = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    abortClassify()
    setProgress(null)
    setBusy({})
    setStage(entriesRef.current.length > 0 ? 'review' : 'capture')
  }, [abortClassify, entriesRef, setBusy, setProgress])

  const reExtract = useCallback(
    (id: string) => {
      void extract([id])
    },
    [extract],
  )

  /* ---------- 確認畫面的編輯 ---------- */

  const updateField = useCallback(
    <K extends keyof Invoice>(id: string, field: K, value: Invoice[K]) => {
      setResults((prev) => {
        const r = prev[id]
        if (!r || r.status !== 'success') return prev
        return { ...prev, [id]: { ...r, invoice: { ...r.invoice, [field]: value } } }
      })
    },
    [setResults],
  )

  const patchChecks = useCallback(
    (id: string, patch: Partial<RowChecks>) => {
      setChecks((prev) => ({ ...prev, [id]: { ...(prev[id] ?? emptyChecks), ...patch } }))
    },
    [setChecks],
  )

  const setAllChecks = useCallback(
    (value: boolean) => {
      setChecks(() => {
        const next: Record<string, RowChecks> = {}
        for (const e of entriesRef.current) {
          next[e.folderName] = { attachment: value, contract: value, returnMail: value }
        }
        return next
      })
    },
    [entriesRef, setChecks],
  )

  /** 清掉某幾筆的辨識結果;withChecks 連勾選欄一起清(整筆被刪除時) */
  const dropEntryState = useCallback(
    (ids: string[], withChecks: boolean) => {
      if (ids.length === 0) return
      setResults((prev) => {
        const next = { ...prev }
        for (const id of ids) delete next[id]
        return next
      })
      if (!withChecks) return
      setChecks((prev) => {
        const next = { ...prev }
        for (const id of ids) delete next[id]
        return next
      })
    },
    [setChecks, setResults],
  )

  const move = useCallback(
    (photoId: string, target: MoveTarget) => {
      const plan = movePhoto(entriesRef.current, unassignedRef.current, photoId, target, () =>
        makeId('e'),
      )
      setEntries(plan.entries)
      setUnassigned(plan.unassigned)
      dropEntryState(plan.removedIds, true)
      // 內容變了,舊的辨識結果不能再用(使用者勾過的送簽欄位保留)
      dropEntryState([...plan.staleIds], false)
      if (plan.staleIds.size > 0) void extract([...plan.staleIds])
    },
    [dropEntryState, entriesRef, extract, makeId, setEntries, setUnassigned, unassignedRef],
  )

  const removeEntry = useCallback(
    (id: string) => {
      setEntries((prev) => prev.filter((e) => e.folderName !== id))
      dropEntryState([id], true)
    },
    [dropEntryState, setEntries],
  )

  const clearUnassigned = useCallback(() => setUnassigned([]), [setUnassigned])

  /** 分類失敗的照片(多半是暫時性錯誤)整批重試 */
  const retryUnassigned = useCallback(() => {
    const failed = unassignedRef.current.filter((p) => !p.meta)
    if (failed.length === 0) return
    setUnassigned((prev) => prev.filter((p) => p.meta))
    setPending((prev) => [
      ...prev,
      ...failed.map((p) => ({ ...p, classifyError: undefined })),
    ])
    void start()
  }, [setPending, setUnassigned, start, unassignedRef])

  const reset = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    abortClassify()
    setPending([])
    setEntries([])
    setUnassigned([])
    setResults({})
    setBusy({})
    setChecks({})
    setProgress(null)
    setPipelineError(null)
    setSkippedNote(null)
    setWriteError(null)
    setDone(null)
    setReport({ status: 'idle' })
    setStage('capture')
  }, [
    abortClassify,
    setBusy,
    setChecks,
    setDone,
    setEntries,
    setPending,
    setProgress,
    setResults,
    setUnassigned,
  ])

  /* ---------- 寫入 ---------- */

  const successResults = useCallback((): SuccessResult[] => {
    const out: SuccessResult[] = []
    for (const entry of entriesRef.current) {
      const r = resultsRef.current[entry.folderName]
      // vendor 以目前的分組為準(結果裡存的是辨識當下的快照)
      if (r?.status === 'success') out.push({ ...r, vendor: entry })
    }
    return out
  }, [entriesRef, resultsRef])

  const archivePhotos = useCallback(
    async (project: Project, month: string, items: SuccessResult[], summary: string[]) => {
      const total = items.length
      const patchArchive = (patch: Partial<ArchiveState>) => {
        setDone((prev) => prev && { ...prev, archive: { ...prev.archive, ...patch } })
      }
      let note = ''
      try {
        let rootId = project.driveFolderId
        if (!rootId) {
          rootId = await createFolder(`${project.name}-請款照片`)
          await depsRef.current.updateProjectDriveFolder(project.name, rootId).catch(() => {
            // 回寫主檔失敗時照片仍上傳,下次會再建一個資料夾,由管理者手動整理
          })
        }
        let uploaded = 0
        const errors: string[] = []
        const nameCount = new Map<string, number>()
        for (let i = 0; i < items.length; i++) {
          const { vendor, invoice } = items[i]
          // 資料夾與檔名用確認後的廠商名稱(使用者可能修正過),同名依序編號
          const name = invoice.vendor_name.trim() || vendor.displayName
          const index = (nameCount.get(name) ?? 0) + 1
          nameCount.set(name, index)
          const outcome = await archiveVendorPhotos(
            rootId,
            month,
            { ...vendor, displayName: name, index },
            invoice,
          )
          uploaded += outcome.uploaded
          errors.push(...outcome.errors)
          patchArchive({ done: i + 1, total, uploaded, errors: [...errors] })
        }
        patchArchive({ status: 'done' })
        note = `照片歸檔 ${uploaded} 張` + (errors.length > 0 ? `(失敗 ${errors.length})` : '')
      } catch (err) {
        patchArchive({
          status: 'failed',
          message: err instanceof Error ? err.message : String(err),
        })
        note = '照片歸檔失敗'
      }

      void appendAuditLog(project.sheetId, {
        user: depsRef.current.user?.email ?? '',
        action: '寫入請款批次',
        detail: `${month}:${[...summary, note].join('、')}`,
      })
    },
    [setDone],
  )

  const write = useCallback(async () => {
    const { activeProject, settings } = depsRef.current
    if (!activeProject?.sheetId) return
    const project = activeProject
    const projectName = project.name || settings.projectName
    const month = `${period.year}年${period.month}月`

    setWriteError(null)
    const ok = successResults()

    // 買受人不符只提醒、不擋:發票開錯對象要退回重開,送出前再讓使用者看一眼
    const buyer = buyerOf(project)
    const buyerIssues = ok.filter((r) => checkBuyer(r.invoice, r.vendor, buyer).length > 0)
    if (buyerIssues.length > 0) {
      const list = buyerIssues
        .map((r) => `・${r.invoice.vendor_name || r.vendor.displayName}(${r.invoice.invoice_no || '無發票號碼'})`)
        .join('\n')
      const goOn = window.confirm(
        `有 ${buyerIssues.length} 筆發票的買受人與「${projectName}」的設定不一致,或沒有讀到統編:\n${list}\n\n按「確定」仍然寫入;按「取消」回去檢查。`,
      )
      if (!goOn) return
    }

    setWriting('check')
    try {
      const parsed: ParsedUpload = {
        rootName: month,
        period: periodOf(period.year, period.month),
        vendors: entriesRef.current,
        totalFiles: 0,
        skippedFiles: 0,
      }
      const rows = buildNewRows(parsed, ok, projectName, checksRef.current, buyer)
      // rows[i] 對應 ok[i],配對以便照片歸檔只處理實際寫入的筆
      let pairs = ok.map((result, i) => ({ result, row: rows[i] }))

      // 跨月查重:比對總表既有發票號碼
      const existing = await readExistingInvoiceNos(project.sheetId)
      const dupPairs = pairs.filter((p) => {
        const no = String(p.row[3] ?? '').trim()
        return no !== '' && existing.has(no)
      })
      if (dupPairs.length > 0) {
        const list = dupPairs.map((p) => `${p.row[5]}(${p.row[3]})`).join('、')
        const skip = window.confirm(
          `總表已經有 ${dupPairs.length} 筆相同的發票號碼:\n${list}\n\n按「確定」跳過這些,只寫入其餘 ${pairs.length - dupPairs.length} 筆;按「取消」先不寫入。`,
        )
        if (!skip) return
        const dupSet = new Set(dupPairs)
        pairs = pairs.filter((p) => !dupSet.has(p))
      }
      if (pairs.length === 0) {
        setWriteError('沒有可寫入的資料(這批發票都已經在總表裡了)')
        return
      }

      setWriting('sheet')
      const res = await appendBillingRows(
        project.sheetId,
        month,
        pairs.map((p) => p.row),
      )

      const items = pairs.map((p) => p.result)
      const summary = [
        `總表 +${res.added} 列`,
        `${month}${res.monthSheetCreated ? '(新建分頁)' : ''} +${res.added} 列`,
        dupPairs.length > 0 ? `跳過重複 ${dupPairs.length} 筆` : '',
      ].filter(Boolean)

      setDone({
        projectName,
        monthName: month,
        added: res.added,
        totalAmount: items.reduce((sum, r) => sum + r.invoice.amount_with_tax, 0),
        skippedDuplicates: dupPairs.length,
        monthSheetCreated: res.monthSheetCreated,
        archive: { status: 'running', done: 0, total: items.length, uploaded: 0, errors: [] },
      })
      setReport({ status: 'idle' })
      setStage('done')

      // 照片歸檔在背景跑,不擋使用者下載請款表(失敗也不影響已寫入的資料)
      void archivePhotos(project, month, items, summary)
    } catch (err) {
      setWriteError(err instanceof Error ? err.message : '寫入 Google Sheet 失敗')
    } finally {
      setWriting(null)
    }
  }, [archivePhotos, checksRef, entriesRef, period, setDone, successResults])

  /* ---------- 本期請款表 ---------- */

  /** 直接用試算表上該月份的資料產生 Excel(內容已在確認畫面核對過,不再多一道預覽) */
  const downloadReport = useCallback(async () => {
    const { activeProject, settings } = depsRef.current
    if (!activeProject?.sheetId) return
    const month = `${period.year}年${period.month}月`
    setReport({ status: 'working' })
    try {
      const rows = await readMonthBillingRows(activeProject.sheetId, month)
      if (rows.length === 0) {
        setReport({ status: 'error', message: `「${month}」目前沒有已寫入的請款資料` })
        return
      }
      const out: PeriodReportRow[] = rows.map((r) => ({
        category: r.category,
        content: r.billingContent,
        amount: r.amount,
        vendor: r.vendorName,
        attachment: r.attachment,
        contract: r.contract,
        returnMail: r.returnMail,
      }))
      await exportPeriodReport(
        out,
        activeProject.name || settings.projectName,
        periodOf(period.year, period.month),
      )
      setReport({ status: 'done', count: rows.length })
    } catch (err) {
      setReport({
        status: 'error',
        message: err instanceof Error ? err.message : '產生 Excel 失敗',
      })
    }
  }, [period])

  /* ---------- 離開頁面前提醒 ---------- */

  const archiving = done?.archive.status === 'running'
  const hasUnsaved = stage !== 'done' && (pending.length > 0 || entries.length > 0)
  useEffect(() => {
    if (!archiving && !hasUnsaved) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [archiving, hasUnsaved])

  return {
    stage,
    setStage,
    period,
    setPeriod,
    monthName,
    pending,
    entries,
    unassigned,
    results,
    busy,
    checks,
    progress,
    pipelineError,
    skippedNote,
    categories,
    writing,
    writeError,
    done,
    report,
    addFiles,
    removePending,
    start,
    cancel,
    reExtract,
    updateField,
    patchChecks,
    setAllChecks,
    move,
    removeEntry,
    clearUnassigned,
    retryUnassigned,
    reset,
    write,
    downloadReport,
    dismissWriteError: () => setWriteError(null),
    dismissPipelineError: () => setPipelineError(null),
  }
}

export type BillingFlow = ReturnType<typeof useBillingFlow>
