/**
 * 目前建案的 Google Sheet 總表 / Drive 照片資料夾快速入口。
 * 放在頁首,任何步驟都點得到;一般使用者不用進管理後台也能開啟。
 */
import { useAuth } from '../hooks/useAuth'
import { folderUrl } from '../lib/google/drive'
import { parseSpreadsheetId, spreadsheetUrl } from '../lib/google/sheets'

export default function ProjectLinks() {
  const { activeProject } = useAuth()
  if (!activeProject) return null

  const sheetId = parseSpreadsheetId(activeProject.sheetId)
  const folderId = activeProject.driveFolderId.trim()

  return (
    <div className="flex items-center gap-2">
      <LinkButton
        href={sheetId ? spreadsheetUrl(sheetId) : ''}
        label="總表"
        colorClass="nb-btn-green"
        icon={<SheetIcon />}
        readyTitle={`開啟「${activeProject.name}」的請款總表(Google Sheet)`}
        emptyTitle="此建案尚未設定 Google Sheet,請管理者到管理後台建立"
      />
      <LinkButton
        href={folderId ? folderUrl(folderId) : ''}
        label="照片"
        colorClass="nb-btn-blue"
        icon={<DriveIcon />}
        readyTitle={`開啟「${activeProject.name}」的請款照片資料夾(Google Drive)`}
        emptyTitle="照片資料夾會在第一次寫入 Google Sheet 時自動建立"
      />
    </div>
  )
}

function LinkButton({
  href,
  label,
  colorClass,
  icon,
  readyTitle,
  emptyTitle,
}: {
  href: string
  label: string
  colorClass: string
  icon: React.ReactNode
  readyTitle: string
  emptyTitle: string
}) {
  if (!href) {
    return (
      <button
        type="button"
        disabled
        title={emptyTitle}
        className="nb-btn px-2.5 py-1.5 text-xs"
      >
        {icon}
        {label}
      </button>
    )
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={readyTitle}
      className={`nb-btn ${colorClass} px-2.5 py-1.5 text-xs no-underline`}
    >
      {icon}
      {label}
      <span aria-hidden className="text-[10px]">
        ↗
      </span>
    </a>
  )
}

function SheetIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
      <rect x="1" y="1" width="14" height="14" fill="#0f9d58" stroke="#111" strokeWidth="1.5" />
      <path d="M4 6h8M4 9h8M4 12h8M7 4v9M11 4v9" stroke="#fff" strokeWidth="1.2" />
    </svg>
  )
}

function DriveIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
      <path d="M6 1.5h4l5 9-2 3.5-5-9z" fill="#ffcf47" stroke="#111" strokeWidth="1.2" />
      <path d="M6 1.5 1 10.5 3 14l5-9z" fill="#4285f4" stroke="#111" strokeWidth="1.2" />
      <path d="M3 14h10l2-3.5H5z" fill="#0f9d58" stroke="#111" strokeWidth="1.2" />
    </svg>
  )
}
