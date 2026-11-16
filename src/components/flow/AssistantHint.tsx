/**
 * 助理的一句話引導:每個畫面最上方固定出現,用白話告訴使用者
 * 「現在是什麼狀況、接下來要做什麼」。整個流程靠這一句帶著走。
 */
import botPhoto from '../../assets/bot-photo.png'

export default function AssistantHint({
  title,
  children,
}: {
  title: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <div className="flex items-start gap-3">
      <img
        src={botPhoto}
        alt=""
        className="mt-0.5 h-10 w-10 shrink-0 rounded-full border border-[var(--ui-sep)] bg-[#ffe9a8] object-cover shadow-sm"
      />
      <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md bg-white px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.05)] ring-[0.5px] ring-[var(--ui-sep)]">
        <p className="text-[15px] font-semibold leading-snug">{title}</p>
        {children && (
          <div className="mt-1 text-[13px] leading-relaxed text-[var(--ui-ink-2)]">{children}</div>
        )}
      </div>
    </div>
  )
}
