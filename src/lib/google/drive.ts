/**
 * Google Drive 照片歸檔(drive.file scope:只能存取由本 app 建立的檔案/資料夾)。
 * 路徑結構:建案資料夾 / 年月 / 廠商名稱 / 照片
 */
import { getAccessToken } from './auth'

const FILES_URL = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files'

async function driveFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const token = await getAccessToken()
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
  })
  if (!res.ok) {
    let message = `Google Drive API 錯誤(${res.status})`
    try {
      const body = (await res.json()) as { error?: { message?: string } }
      if (body.error?.message) message = body.error.message
    } catch {
      // 保留預設訊息
    }
    if (res.status === 404) {
      message = '找不到資料夾。注意:Drive 資料夾必須由本系統建立才有存取權(在管理後台按「建立資料夾」)'
    }
    throw Object.assign(new Error(message), { status: res.status })
  }
  return (await res.json()) as T
}

export async function createFolder(name: string, parentId?: string): Promise<string> {
  const data = await driveFetch<{ id: string }>(FILES_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  })
  return data.id
}

async function findChildFolder(parentId: string, name: string): Promise<string | null> {
  const q = [
    `name = '${name.replace(/'/g, "\\'")}'`,
    `'${parentId}' in parents`,
    `mimeType = 'application/vnd.google-apps.folder'`,
    'trashed = false',
  ].join(' and ')
  // 若先前已誤建重複資料夾,一律選最早建立的那個,讓後續上傳收斂到同一個
  const data = await driveFetch<{ files: { id: string }[] }>(
    `${FILES_URL}?q=${encodeURIComponent(q)}&fields=files(id)&orderBy=createdTime&pageSize=10`,
  )
  return data.files[0]?.id ?? null
}

/**
 * 資料夾解析快取。
 *
 * Drive 的搜尋索引是最終一致的:剛用 API 建好的資料夾,files.list 可能要
 * 隔數十秒才查得到。沒有快取的話,分批上傳(或同一批的第二個廠商)會因為
 * 查不到而重複建立「2026年8月」。
 *
 * - 記憶體層存 Promise,讓同時發出的請求共用同一次解析
 * - localStorage 層跨頁面重整/隔天再上傳仍然有效;取用前會先確認該資料夾
 *   還在(可能被手動刪除或丟到垃圾桶),失效就丟棄重找
 */
const FOLDER_MAP_KEY = 'billing-bot:drive-folders'
const folderCache = new Map<string, Promise<string>>()

function readFolderMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(FOLDER_MAP_KEY)
    return raw ? (JSON.parse(raw) as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function rememberFolder(key: string, id: string): void {
  try {
    const map = readFolderMap()
    map[key] = id
    localStorage.setItem(FOLDER_MAP_KEY, JSON.stringify(map))
  } catch {
    // localStorage 不可用(無痕/配額滿)時,退回只靠記憶體快取
  }
}

function forgetFolder(key: string): void {
  try {
    const map = readFolderMap()
    delete map[key]
    localStorage.setItem(FOLDER_MAP_KEY, JSON.stringify(map))
  } catch {
    // 同上,忽略
  }
}

/**
 * 確認記住的資料夾仍存在且未被丟到垃圾桶。
 * 只有 404(真的不見了)才判定失效;其他錯誤(斷網、token 過期)照實往上拋,
 * 否則會被誤判成「不存在」而又建一個重複的資料夾。
 */
async function folderStillUsable(id: string): Promise<boolean> {
  try {
    const data = await driveFetch<{ trashed?: boolean }>(
      `${FILES_URL}/${encodeURIComponent(id)}?fields=trashed`,
    )
    return data.trashed !== true
  } catch (err) {
    if ((err as { status?: number }).status === 404) return false
    throw err
  }
}

async function findOrCreateFolder(key: string, parentId: string, name: string): Promise<string> {
  const remembered = readFolderMap()[key]
  if (remembered && (await folderStillUsable(remembered))) return remembered
  if (remembered) forgetFolder(key)

  const found = (await findChildFolder(parentId, name)) ?? (await createFolder(name, parentId))
  rememberFolder(key, found)
  return found
}

/** 逐層找或建資料夾,回傳最深層的資料夾 ID */
export async function ensureFolderPath(rootId: string, segments: string[]): Promise<string> {
  let parent = rootId
  for (const seg of segments) {
    const name = sanitizeName(seg)
    const key = `${parent}/${name}`
    let pending = folderCache.get(key)
    if (!pending) {
      pending = findOrCreateFolder(key, parent, name)
      // 失敗不要留下壞掉的快取,下次重試
      pending.catch(() => folderCache.delete(key))
      folderCache.set(key, pending)
    }
    parent = await pending
  }
  return parent
}

/** multipart/related 上傳檔案到指定資料夾 */
export async function uploadFileToFolder(
  folderId: string,
  filename: string,
  file: File,
): Promise<string> {
  const boundary = 'billing_bot_upload_boundary'
  const metadata = { name: sanitizeName(filename), parents: [folderId] }
  const body = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`,
      file,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` },
  )
  const data = await driveFetch<{ id: string }>(`${UPLOAD_URL}?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  })
  return data.id
}

/** 去除 Drive/檔案系統不允許或易出問題的字元 */
export function sanitizeName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim() || '未命名'
}

export function folderUrl(id: string): string {
  return `https://drive.google.com/drive/folders/${id}`
}
