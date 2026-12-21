/**
 * 登入過期(約 1 小時)時跳出的「請重新登入」。
 *
 * 續取 token 一定要開 Google 視窗,只有使用者親手點擊時瀏覽器才會放行,所以用按鈕而不是自動續取。
 * 刻意不蓋住整個畫面:過期當下可能正在拍照或修改欄位,這些不需要登入,可以先做完再登入。
 */
import { useRef, useState, useSyncExternalStore } from 'react'
import { isSessionExpired, reauthenticate, subscribeSessionExpired } from '../lib/google/auth'
import Icon from './Icon'

export default function SessionExpired() {
  const expired = useSyncExternalStore(subscribeSessionExpired, isSessionExpired)
  return expired ? <ReloginCard /> : null
}

function ReloginCard() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const attemptRef = useRef(0)

  const relogin = async () => {
    // 等待中仍可再按:手機上直接關掉 Google 分頁時不一定會收到通知,不能卡住。只認最後一次的結果
    const attempt = ++attemptRef.current
    setBusy(true)
    setError(null)
    try {
      await reauthenticate()
    } catch (err) {
      if (attempt === attemptRef.current) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (attempt === attemptRef.current) setBusy(false)
    }
  }

  return (
    // 層級要高過連續拍照(z-70)與所有對話框
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[80] flex justify-center px-4 pt-[calc(env(safe-area-inset-top)+12px)]">
      <div
        role="alert"
        className="ui-card ui-anim-pop pointer-events-auto w-full max-w-md p-4 text-[var(--ui-ink)] shadow-[0_8px_30px_rgba(0,0,0,0.25)] ring-2 ring-[var(--ui-amber)]"
      >
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--ui-amber)] text-white">
            <Icon name="key" size={18} />
          </span>
          <div className="min-w-0">
            <p className="text-[15px] font-semibold">登入已過期,請重新登入</p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--ui-ink-2)]">
              照片和修改的內容都還在,登入後會從剛才的地方接著做。
            </p>
          </div>
        </div>
        {error && (
          <p className="ui-note ui-note-red mt-3 break-words px-3 py-2 text-[13px]">{error}</p>
        )}
        <button
          type="button"
          onClick={() => void relogin()}
          className="ui-btn ui-btn-primary ui-btn-lg mt-3 w-full"
        >
          {busy ? '等待登入中…(可再按一次)' : '重新登入'}
        </button>
      </div>
    </div>
  )
}
