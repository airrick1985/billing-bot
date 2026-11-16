/**
 * 連續拍照的相機畫面。
 *
 * 系統內建的拍照(<input capture>)一次只能拍一張,拍完就跳回網頁,
 * 一疊單據要來回按很多次。這裡直接在網頁裡開鏡頭,快門可以一直按,
 * 每拍一張就交給上層(同時在背景送去辨識),全部拍完再按「完成」。
 *
 * 鏡頭開不起來(沒給權限、瀏覽器不支援、非 HTTPS)時通知上層改用系統相機。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Icon from '../Icon'

type Props = {
  /** 每拍一張就呼叫一次 */
  onCapture: (file: File) => void
  onClose: () => void
  /** 鏡頭無法使用,請上層改用系統相機 */
  onUnavailable: (reason: string) => void
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

export default function CameraCapture({ onCapture, onClose, onUnavailable }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [ready, setReady] = useState(false)
  const [count, setCount] = useState(0)
  const [lastUrl, setLastUrl] = useState('')
  const [flash, setFlash] = useState(false)
  const [busy, setBusy] = useState(false)

  // 上層每次 render 都會給新的函式,用 ref 接住,避免鏡頭因此被重開
  const unavailableRef = useRef(onUnavailable)
  useEffect(() => {
    unavailableRef.current = onUnavailable
  })

  useEffect(() => {
    let cancelled = false
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        // 後鏡頭、盡量高解析度:單據上的統編與發票號碼字很小
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 3840 },
          height: { ideal: 2160 },
        },
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          void video.play().catch(() => {
            // 自動播放被擋時,使用者點一下畫面就會開始
          })
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return
        const name = err instanceof DOMException ? err.name : ''
        unavailableRef.current(
          name === 'NotAllowedError'
            ? '沒有相機權限,已改用系統相機(一次拍一張)。想連續拍的話,請在瀏覽器設定允許這個網站使用相機。'
            : '這個瀏覽器開不了連續拍照,已改用系統相機(一次拍一張)。',
        )
      })
    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [])

  // 縮圖網址在換張或關閉時釋放
  useEffect(() => {
    return () => {
      if (lastUrl) URL.revokeObjectURL(lastUrl)
    }
  }, [lastUrl])

  // 相機開著時鎖住背景頁面捲動
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  const shoot = useCallback(async () => {
    const video = videoRef.current
    if (!video || !video.videoWidth || busy) return
    setBusy(true)
    setFlash(true)
    navigator.vibrate?.(15)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      canvas.getContext('2d')?.drawImage(video, 0, 0)
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.92),
      )
      if (!blob) return
      const n = count + 1
      const file = new File([blob], `拍照-${stamp(new Date())}-${n}.jpg`, {
        type: 'image/jpeg',
        lastModified: Date.now(),
      })
      setCount(n)
      setLastUrl(URL.createObjectURL(blob))
      onCapture(file)
    } finally {
      setBusy(false)
      setTimeout(() => setFlash(false), 120)
    }
  }, [busy, count, onCapture])

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="連續拍照"
      className="fixed inset-0 z-[70] flex flex-col bg-black text-white"
    >
      <div className="relative min-h-0 flex-1">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          onLoadedMetadata={() => setReady(true)}
          onClick={() => void videoRef.current?.play()}
          className="h-full w-full object-contain"
        />
        {!ready && (
          <div className="absolute inset-0 grid place-items-center">
            <div className="text-center">
              <span
                className="ui-spinner"
                style={{ width: 28, height: 28, borderColor: 'rgba(255,255,255,.25)', borderTopColor: '#fff' }}
              />
              <p className="mt-3 text-[14px] text-white/70">正在開啟相機…</p>
            </div>
          </div>
        )}
        {/* 快門的白閃,讓使用者確定「拍到了」 */}
        <div
          aria-hidden
          className={`pointer-events-none absolute inset-0 bg-white transition-opacity duration-100 ${
            flash ? 'opacity-70' : 'opacity-0'
          }`}
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center bg-gradient-to-b from-black/60 to-transparent px-4 pb-8 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <p className="rounded-full bg-black/45 px-3.5 py-1.5 text-[13px] font-medium backdrop-blur">
            {count === 0 ? '一張一張拍,發票和請款單不用照順序' : `已拍 ${count} 張,可以繼續拍下一張`}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 items-center px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4">
        <div className="justify-self-start">
          {lastUrl ? (
            <div className="relative">
              <img
                src={lastUrl}
                alt="上一張"
                className="h-14 w-14 rounded-xl border border-white/30 object-cover"
              />
              <span className="absolute -right-2 -top-2 grid h-6 min-w-6 place-items-center rounded-full bg-[var(--ui-accent)] px-1.5 text-[12px] font-semibold">
                {count}
              </span>
            </div>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-full px-2 py-2 text-[16px] text-white/85"
            >
              取消
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => void shoot()}
          disabled={!ready}
          aria-label="拍照"
          className="grid h-[76px] w-[76px] cursor-pointer place-items-center justify-self-center rounded-full border-4 border-white transition active:scale-95 disabled:opacity-40"
        >
          <span className="h-[60px] w-[60px] rounded-full bg-white transition active:bg-white/70" />
        </button>

        <button
          type="button"
          onClick={onClose}
          disabled={count === 0}
          className="flex min-h-11 cursor-pointer items-center gap-1.5 justify-self-end rounded-full bg-[var(--ui-accent)] px-4 text-[16px] font-semibold transition active:scale-95 disabled:invisible"
        >
          <Icon name="check" size={17} strokeWidth={2.4} />
          完成
        </button>
      </div>
    </div>
  )
}
