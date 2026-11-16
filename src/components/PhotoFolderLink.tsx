/**
 * 目前建案的「照片資料夾」(Google Drive)入口。
 *
 * 資料夾原本要等第一次寫入才會建立,在那之前沒有東西可以開。
 * 這裡讓它隨時可開:已經有資料夾就是一般連結;還沒有的話,按下去當場建立、
 * 記回系統主檔,然後開啟 —— 之後寫入時歸檔的照片就會放進同一個資料夾。
 */
import { useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import { createFolder, folderUrl } from '../lib/google/drive'
import Icon from './Icon'

export default function PhotoFolderLink({
  className,
  label = '照片資料夾',
  iconSize = 16,
}: {
  className?: string
  label?: string
  iconSize?: number
}) {
  const { activeProject, updateProjectDriveFolder } = useAuth()
  const [creating, setCreating] = useState(false)

  if (!activeProject) return null
  const folderId = activeProject.driveFolderId.trim()

  if (folderId) {
    return (
      <a
        href={folderUrl(folderId)}
        target="_blank"
        rel="noreferrer"
        title={`開啟「${activeProject.name}」的請款照片資料夾(Google Drive)`}
        className={className}
      >
        <Icon name="folder" size={iconSize} className="text-[var(--ui-accent)]" />
        {label}
        <Icon name="external" size={11} className="opacity-50" />
      </a>
    )
  }

  const createAndOpen = async () => {
    // 分頁要在點擊當下同步開啟;等資料夾建好才開會被瀏覽器當成彈出視窗擋掉
    const tab = window.open('', '_blank')
    if (tab) tab.opener = null
    setCreating(true)
    try {
      const id = await createFolder(`${activeProject.name}-請款照片`)
      if (tab) tab.location.href = folderUrl(id)
      else window.location.assign(folderUrl(id))
      try {
        await updateProjectDriveFolder(activeProject.name, id)
      } catch {
        window.alert(
          '照片資料夾已建立並開啟,但沒辦法記錄到系統主檔(可能沒有編輯權限)。請通知管理者,否則下次寫入時會再建立一個新的資料夾。',
        )
      }
    } catch (err) {
      tab?.close()
      window.alert(`建立照片資料夾失敗:${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setCreating(false)
    }
  }

  return (
    <button
      type="button"
      onClick={() => void createAndOpen()}
      disabled={creating}
      title="這個建案還沒有照片資料夾,按一下建立並開啟"
      className={className}
    >
      <Icon name="folder" size={iconSize} className="text-[var(--ui-accent)]" />
      {creating ? '建立中…' : label}
      <Icon name="external" size={11} className="opacity-50" />
    </button>
  )
}
