/**
 * 送 OCR 前的圖片壓縮:長邊縮到 1600px、轉 JPEG。
 * 手機原圖 3~8MB → 約 300~600KB,省 API 費用也避免 Proxy 請求超過大小上限。
 *
 * iPhone 的 HEIC 瀏覽器解不開(createImageBitmap 會失敗),先用 heic2any
 * 解成 JPEG 再壓;沒有這一步的話 HEIC 會原檔送出 —— 一批照片很容易超過
 * Vercel 4.5MB 的請求上限,而且 OpenAI 也不吃 HEIC。
 * 仍然解不開的格式或 PDF 直接回傳原檔。
 */
import { heicToJpeg, isHeicFile } from './heic'

const MAX_DIMENSION = 1600
/** 一張照片裡有兩份單據時字只剩一半大,多留一點解析度(檔案約大一倍,不要整批都用) */
export const SHARP_DIMENSION = 2400
const JPEG_QUALITY = 0.82
/** 已經夠小的 JPEG 不重壓,避免畫質無謂折損 */
const SKIP_BELOW_BYTES = 1_000_000

/**
 * 同一張照片會被送兩次(先分類、再抽取),壓縮結果以 File 物件(與尺寸)為鍵共用,
 * 第二次直接拿現成的。WeakMap 讓照片被移除後壓縮檔跟著被回收。
 */
const cache = new WeakMap<File, Map<number, Promise<File>>>()

export function compressImage(input: File, maxDimension = MAX_DIMENSION): Promise<File> {
  const sizes = cache.get(input) ?? new Map<number, Promise<File>>()
  cache.set(input, sizes)
  const hit = sizes.get(maxDimension)
  if (hit) return hit
  const task = compress(input, maxDimension)
  sizes.set(maxDimension, task)
  return task
}

async function compress(input: File, maxDimension: number): Promise<File> {
  if (input.type === 'application/pdf' || /\.pdf$/i.test(input.name)) return input

  let file = input
  if (isHeicFile(input)) {
    try {
      file = await heicToJpeg(input)
    } catch {
      // 解不開就照原樣送,至少不會中斷辨識
      return input
    }
  }

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return file
  }

  try {
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && /jpe?g/i.test(file.type) && file.size <= SKIP_BELOW_BYTES) {
      return file
    }

    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY),
    )
    if (!blob || blob.size >= file.size) return file

    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', {
      type: 'image/jpeg',
    })
  } finally {
    bitmap.close()
  }
}
