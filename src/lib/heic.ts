/**
 * HEIC/HEIF 解碼。
 *
 * iPhone 預設拍 HEIC(HEVC 編碼),除了 Safari 之外的瀏覽器都無法原生顯示,
 * `<img>` 會直接 onError,createImageBitmap 也會失敗。這裡在前端解成 JPEG,
 * 讓縮圖與燈箱看得到內容。
 *
 * 解碼器(libheif)約 1.3MB 且解一張要數百毫秒到數秒,所以:
 * - 動態載入,沒遇到 HEIC 就完全不下載
 * - 同一個 File 物件共用同一個解碼 Promise,縮圖解過的燈箱直接拿現成的
 */

/** 副檔名或 MIME 命中就算;拖曳進來的檔案 type 常常是空字串,不能只看 MIME */
export function isHeicFile(file: File, name = file.name): boolean {
  return /image\/hei[cf]/i.test(file.type) || /\.(heic|heif)$/i.test(name)
}

const cache = new WeakMap<File, Promise<File>>()

export function heicToJpeg(file: File): Promise<File> {
  const hit = cache.get(file)
  if (hit) return hit

  const task = (async () => {
    const { default: heic2any } = await import('heic2any')
    const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.85 })
    const blob = Array.isArray(out) ? out[0] : out
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    })
  })()

  // 失敗就別留在快取裡,下次還能重試
  task.catch(() => cache.delete(file))
  cache.set(file, task)
  return task
}
