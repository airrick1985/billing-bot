/**
 * 請款流程頁:把四個畫面(拍照上傳 → AI 處理中 → 確認 → 完成下載)接到流程狀態上。
 * 狀態本身在 useBillingFlow,由上層持有,切到管理後台再回來不會遺失。
 */
import { useState } from 'react'
import type * as XLSX from 'xlsx'
import ApiKeyBar from '../components/ApiKeyBar'
import MergeDialog from '../components/MergeDialog'
import Icon from '../components/Icon'
import PeriodReportDialog from '../components/PeriodReportDialog'
import PhotoFolderLink from '../components/PhotoFolderLink'
import CaptureStage from '../components/flow/CaptureStage'
import DoneStage from '../components/flow/DoneStage'
import ProcessingStage from '../components/flow/ProcessingStage'
import ReviewStage from '../components/flow/ReviewStage'
import { useAuth } from '../hooks/useAuth'
import { periodOf, type BillingFlow } from '../hooks/useBillingFlow'
import { effectiveOcr } from '../lib/effectiveOcr'
import {
  analyzeMerge,
  executeMerge,
  exportToExcel,
  type MergeChoices,
  type MergePlan,
} from '../lib/exportExcel'
import { folderUrl } from '../lib/google/drive'
import { parseSpreadsheetId, spreadsheetUrl } from '../lib/google/sheets'
import { isProxyEnabled } from '../lib/ocrProxy'
import { PROVIDERS, type ProviderId } from '../lib/providers'
import type { OcrResult } from '../lib/runOcr'
import type { ProviderConfig, Settings } from '../lib/settings'
import type { ParsedUpload } from '../lib/upload'
import { buyerOf } from '../lib/validation'

type Props = {
  flow: BillingFlow
  settings: Settings
  onUpdateProvider: (id: ProviderId, patch: Partial<ProviderConfig>) => void
}

export default function FlowPage({ flow, settings, onUpdateProvider }: Props) {
  const { projects, activeProject, setActiveProjectName, role, ocrConfig } = useAuth()
  const [showReport, setShowReport] = useState(false)
  const [mergeState, setMergeState] = useState<{ plan: MergePlan; workbook: XLSX.WorkBook } | null>(
    null,
  )
  const [notice, setNotice] = useState<string | null>(null)

  const projectName = activeProject?.name || settings.projectName
  const sheetId = activeProject ? parseSpreadsheetId(activeProject.sheetId) : ''
  const period = periodOf(flow.period.year, flow.period.month)
  const buyer = buyerOf(activeProject)

  // 開始辨識前的必要條件;缺什麼就明講,不要讓按鈕默默不能按
  const target = effectiveOcr(settings, ocrConfig)
  const hasKey = isProxyEnabled() || settings.providers[target.provider].apiKey.trim() !== ''
  const blockReason = !activeProject
    ? '請先選擇建案'
    : !hasKey
      ? `請先在上方輸入 ${PROVIDERS[target.provider].displayName} API Key`
      : !target.model.trim()
        ? '管理者尚未設定 AI 模型(管理後台 → 全域 OCR 設定)'
        : null

  /* ---- 備援:不寫試算表,直接產生 / 附加 Excel ---- */

  const snapshot = (): { parsed: ParsedUpload; results: OcrResult[] } => {
    const results: OcrResult[] = []
    for (const entry of flow.entries) {
      const r = flow.results[entry.folderName]
      if (r?.status === 'success') results.push({ ...r, vendor: entry })
    }
    return {
      parsed: {
        rootName: flow.monthName,
        period,
        vendors: flow.entries,
        totalFiles: 0,
        skippedFiles: 0,
      },
      results,
    }
  }

  const exportExcel = () => {
    const { parsed, results } = snapshot()
    exportToExcel(parsed, results, projectName, flow.checks, buyer)
    setNotice(`已下載這批 ${results.length} 筆的 Excel(尚未寫入 Google Sheet)`)
  }

  const mergeFile = async (file: File) => {
    setNotice(null)
    try {
      const { parsed, results } = snapshot()
      const { plan, workbook } = await analyzeMerge(
        file,
        parsed,
        results,
        projectName,
        flow.checks,
        buyer,
      )
      if (!plan.monthSheetExists && plan.duplicates.length === 0) {
        const r = executeMerge(
          workbook,
          plan,
          { duplicateAction: 'skip', monthAction: 'merge' },
          projectName,
        )
        setNotice(
          `已附加到 ${plan.filename}:總表 +${r.summaryAdded} 列,${plan.monthSheetName} +${r.monthAdded} 列`,
        )
        return
      }
      setMergeState({ plan, workbook })
    } catch (err) {
      setNotice(`讀取 Excel 失敗:${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const confirmMerge = (choices: MergeChoices) => {
    if (!mergeState) return
    try {
      const r = executeMerge(mergeState.workbook, mergeState.plan, choices, projectName)
      setNotice(
        `已附加到 ${mergeState.plan.filename}:總表 +${r.summaryAdded} 列,${mergeState.plan.monthSheetName} +${r.monthAdded} 列`,
      )
    } catch (err) {
      setNotice(`附加失敗:${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setMergeState(null)
    }
  }

  const confirmReset = () => {
    if (window.confirm('確定清空這一批?所有照片與辨識結果都會移除(已寫入試算表的不受影響)。')) {
      setNotice(null)
      flow.reset()
    }
  }

  return (
    <>
      {flow.stage === 'capture' && (
        <CaptureStage
          projects={projects}
          activeProject={activeProject}
          onProjectChange={setActiveProjectName}
          role={role}
          period={flow.period}
          onPeriodChange={flow.setPeriod}
          pending={flow.pending}
          onAddFiles={flow.addFiles}
          onRemove={flow.removePending}
          entryCount={flow.entries.length}
          onBackToReview={() => flow.setStage('review')}
          onStart={() => void flow.start()}
          blockReason={blockReason}
          error={flow.pipelineError}
          skippedNote={flow.skippedNote}
          onOpenReport={() => setShowReport(true)}
          links={
            <>
              {sheetId && (
                <a
                  href={spreadsheetUrl(sheetId)}
                  target="_blank"
                  rel="noreferrer"
                  className="ui-btn px-3 py-1.5 text-[13px]"
                >
                  <Icon name="table" size={16} className="text-[var(--ui-green-strong)]" />
                  請款總表
                  <Icon name="external" size={11} className="opacity-50" />
                </a>
              )}
              <PhotoFolderLink className="ui-btn px-3 py-1.5 text-[13px]" />
            </>
          }
          keyBar={
            <ApiKeyBar
              settings={settings}
              ocrConfig={ocrConfig}
              onUpdateProvider={onUpdateProvider}
            />
          }
        />
      )}

      {flow.stage === 'processing' && (
        <ProcessingStage progress={flow.progress} onCancel={flow.cancel} />
      )}

      {flow.stage === 'review' && (
        <ReviewStage
          projectName={projectName}
          buyer={buyer}
          monthName={flow.monthName}
          entries={flow.entries}
          unassigned={flow.unassigned}
          results={flow.results}
          busy={flow.busy}
          checks={flow.checks}
          categories={flow.categories}
          canWrite={!!sheetId}
          writing={flow.writing}
          writeError={flow.writeError ?? flow.pipelineError}
          onDismissWriteError={() => {
            flow.dismissWriteError()
            flow.dismissPipelineError()
          }}
          onUpdateField={flow.updateField}
          onChecks={flow.patchChecks}
          onSetAllChecks={flow.setAllChecks}
          onMove={flow.move}
          onRemoveEntry={flow.removeEntry}
          onReExtract={flow.reExtract}
          onClearUnassigned={flow.clearUnassigned}
          onRetryUnassigned={flow.retryUnassigned}
          onAddMore={() => flow.setStage('capture')}
          onWrite={() => void flow.write()}
          onReset={confirmReset}
          onExportExcel={exportExcel}
          onMergeFile={(file) => void mergeFile(file)}
          notice={notice}
        />
      )}

      {flow.stage === 'done' && flow.done && (
        <DoneStage
          done={flow.done}
          report={flow.report}
          onDownload={() => void flow.downloadReport()}
          onPreview={() => setShowReport(true)}
          onRestart={() => {
            setNotice(null)
            flow.reset()
          }}
          sheetUrl={sheetId ? spreadsheetUrl(sheetId) : ''}
          folderUrl={
            activeProject?.driveFolderId.trim() ? folderUrl(activeProject.driveFolderId.trim()) : ''
          }
        />
      )}

      {showReport && sheetId && (
        <PeriodReportDialog
          sheetId={sheetId}
          projectName={projectName}
          period={period}
          monthName={flow.monthName}
          onClose={() => setShowReport(false)}
        />
      )}

      {mergeState && (
        <MergeDialog
          plan={mergeState.plan}
          onConfirm={confirmMerge}
          onCancel={() => setMergeState(null)}
        />
      )}
    </>
  )
}
