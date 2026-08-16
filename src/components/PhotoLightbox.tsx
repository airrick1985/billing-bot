/**
 * 上傳照片的縮圖與燈箱放大。
 *
 * 照片完全沒有離開瀏覽器:預覽一律用 URL.createObjectURL 讀本機的 File 物件,
 * 不需要先上傳。元件卸載時 revoke,否則整批照片會一直佔著記憶體。
 */
import { useEffect, useState } from 'react'
import { heicToJpeg, isHeicFile } from '../lib/heic'
import { isPdfFile, type VendorFile } from '../lib/upload'

/**
 * 產生檔案的本機預覽網址。
 *
 * ⚠ 網址必須在 effect 內建立,才能和 cleanup 的 revoke 成對。
 * 若改用 useMemo 建立,StrictMode(開發模式)的 mount→cleanup→mount 會先
 * revoke 掉網址,第二次 mount 卻因為 useMemo 不重算而沿用同一個失效網址,
 * 結果每張圖都載入失敗。這是 setState-in-effect 規則涵蓋不到的外部資源生命週期。
 */
function useObjectUrl(file: File | null): string {
  const [url, setUrl] = useState('')

  useEffect(() => {
    if (!file) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 見上方說明
      setUrl('')
      return
    }
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => {
      URL.revokeObjectURL(next)
    }
  }, [file])

  return url
}

type Preview = {
  url: string
  /** 網址還沒備妥(建立中或 HEIC 解碼中);此時不要 render <img>,空 src 會誤觸 onError */
  loading: boolean
  error: string | null
}

/**
 * 可顯示的預覽網址。HEIC 先在前端解成 JPEG(解碼器動態載入、同檔共用),
 * 其餘格式直接用原檔。
 */
function usePreviewUrl(file: File | null, name: string): Preview {
  const needsDecode = !!file && isHeicFile(file, name)
  const [decoded, setDecoded] = useState<{ src: File; out: File | null; error: string | null }>()

  useEffect(() => {
    if (!file || !needsDecode) return
    let cancelled = false
    heicToJpeg(file)
      .then((out) => {
        if (!cancelled) setDecoded({ src: file, out, error: null })
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setDecoded({
            src: file,
            out: null,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [file, needsDecode])

  // decoded.src 用來確認拿到的是「這個檔」的結果,換張時不會沿用上一張的
  const done = needsDecode && decoded?.src === file
  const failed = done && decoded.out === null
  const source = needsDecode ? (done ? decoded.out : null) : file
  const url = useObjectUrl(source)

  return {
    url,
    loading: !!file && !url && !failed,
    error: failed ? (decoded.error ?? '解碼失敗') : null,
  }
}

/** 檔案清單用的小縮圖 */
export function PhotoThumb({ file, onClick }: { file: VendorFile; onClick: () => void }) {
  const pdf = isPdfFile(file)
  const preview = usePreviewUrl(pdf ? null : file.file, file.name)
  const [broken, setBroken] = useState(false)

  return (
    <button
      type="button"
      onClick={onClick}
      title={`放大檢視 ${file.name}`}
      className="nb-frame h-11 w-11 shrink-0 overflow-hidden bg-[var(--nb-bg)] p-0 transition hover:shadow-[3px_3px_0_0_#111]"
    >
      {pdf ? (
        <Badge>PDF</Badge>
      ) : preview.loading ? (
        <Badge>
          <span className="animate-pulse">◌</span>
        </Badge>
      ) : preview.error || broken ? (
        <Badge>IMG</Badge>
      ) : (
        <img
          src={preview.url}
          alt={file.name}
          loading="lazy"
          onError={() => setBroken(true)}
          className="h-full w-full object-cover"
        />
      )}
    </button>
  )
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="grid h-full w-full place-items-center text-[9px] font-extrabold text-neutral-600">
      {children}
    </span>
  )
}

/** 燈箱:← → 換張、Esc 關閉、點背景關閉 */
export function PhotoLightbox({
  files,
  index,
  onIndexChange,
  onClose,
}: {
  files: VendorFile[]
  index: number
  onIndexChange: (i: number) => void
  onClose: () => void
}) {
  const current = files[index]
  const pdf = current ? isPdfFile(current) : false
  const preview = usePreviewUrl(current && !pdf ? current.file : null, current?.name ?? '')
  const pdfUrl = useObjectUrl(current && pdf ? current.file : null)
  const [broken, setBroken] = useState(false)

  // 換張時重置載入失敗狀態,否則第一張失敗會讓後面每張都顯示失敗
  const [prevIndex, setPrevIndex] = useState(index)
  if (index !== prevIndex) {
    setPrevIndex(index)
    setBroken(false)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') onIndexChange((index - 1 + files.length) % files.length)
      else if (e.key === 'ArrowRight') onIndexChange((index + 1) % files.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, files.length, onIndexChange, onClose])

  if (!current) return null

  const heic = isHeicFile(current.file, current.name)

  return (
    <div className="fixed inset-0 z-[60] flex flex-col p-4">
      <div className="absolute inset-0 bg-black/85" onClick={onClose} />

      <div className="relative flex items-center justify-between gap-3 text-white">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold">{current.name}</p>
          <p className="text-xs text-white/70">
            {index + 1} / {files.length}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="nb-btn shrink-0 bg-white px-3 py-1.5 text-sm"
        >
          關閉 ✕
        </button>
      </div>

      <div className="relative mt-3 flex min-h-0 flex-1 items-center gap-3">
        {files.length > 1 && (
          <NavButton
            label="‹"
            title="上一張"
            onClick={() => onIndexChange((index - 1 + files.length) % files.length)}
          />
        )}

        {/*
          self-stretch 是關鍵:外層那排是 items-center,子項預設不會被拉伸,
          容器高度會變成由圖片自己撐出來,圖片的 max-h-full 就等於沒有上限。
          撐滿整排高度後,max-h-full 才有真正的參考高度。
        */}
        <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center self-stretch">
          {pdf ? (
            pdfUrl && <iframe src={pdfUrl} title={current.name} className="h-full w-full bg-white" />
          ) : preview.loading ? (
            <div className="text-center text-white">
              <div className="nb-frame mx-auto h-8 w-8 animate-spin border-t-[var(--nb-yellow)]" />
              <p className="mt-3 text-sm font-bold">{heic ? 'HEIC 解碼中…' : '載入中…'}</p>
              {heic && (
                <p className="mt-1 text-xs text-white/70">
                  iPhone 照片需要轉檔才能顯示,第一張會久一點
                </p>
              )}
            </div>
          ) : preview.error || broken ? (
            <div className="nb-card max-w-md bg-white p-6 text-sm font-bold">
              這張照片無法在瀏覽器顯示。
              <br />
              辨識不受影響,照片仍會正常上傳與歸檔。
              {preview.error && (
                <p className="mt-2 break-words text-xs font-medium text-neutral-500">
                  原因:{preview.error}
                </p>
              )}
            </div>
          ) : (
            <img
              src={preview.url}
              alt={current.name}
              onError={() => setBroken(true)}
              className="max-h-full max-w-full object-contain"
            />
          )}
        </div>

        {files.length > 1 && (
          <NavButton
            label="›"
            title="下一張"
            onClick={() => onIndexChange((index + 1) % files.length)}
          />
        )}
      </div>
    </div>
  )
}

function NavButton({
  label,
  title,
  onClick,
}: {
  label: string
  title: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="nb-btn h-12 w-10 shrink-0 bg-white text-2xl leading-none"
    >
      {label}
    </button>
  )
}
