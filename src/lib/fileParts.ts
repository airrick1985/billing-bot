/**
 * 把上傳的檔案轉成送給 AI 的格式(個人 Key 直連用的 SDK part、Proxy 用的 base64)。
 * 圖片一律先壓縮;PDF 原檔送出。分類與抽取兩個階段共用。
 */
import { compressImage } from './imageCompress'
import { isPdfFile, type VendorFile } from './upload'
import type { ProxyFile } from './ocrProxy'

type Source = Pick<VendorFile, 'file' | 'name'>

export type ImagePart = { type: 'image'; image: string }
export type FilePart = { type: 'file'; data: string; mediaType: string }
export type TextPart = { type: 'text'; text: string }

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error(`讀取檔案失敗:${file.name}`))
    reader.readAsDataURL(file)
  })
}

async function prepare(src: Source, maxDimension?: number): Promise<File> {
  return isPdfFile(src) ? src.file : compressImage(src.file, maxDimension)
}

export async function fileToPart(
  src: Source,
  maxDimension?: number,
): Promise<ImagePart | FilePart> {
  const dataUrl = await readFileAsDataUrl(await prepare(src, maxDimension))
  if (isPdfFile(src)) {
    return { type: 'file', data: dataUrl, mediaType: 'application/pdf' }
  }
  return { type: 'image', image: dataUrl }
}

export async function fileToProxyFile(src: Source, maxDimension?: number): Promise<ProxyFile> {
  const dataUrl = await readFileAsDataUrl(await prepare(src, maxDimension))
  const m = dataUrl.match(/^data:([^;,]+);base64,(.*)$/s)
  if (!m) throw new Error(`無法編碼檔案:${src.name}`)
  return {
    mediaType: isPdfFile(src) ? 'application/pdf' : m[1],
    data: m[2],
  }
}
