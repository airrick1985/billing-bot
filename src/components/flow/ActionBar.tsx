/**
 * 固定在畫面底部的動作列(毛玻璃)。每個畫面的「下一步」都放在這裡,
 * 位置永遠不變 —— 手機單手按得到,桌機也不用捲到最底才找得到。
 */
export default function ActionBar({
  info,
  children,
}: {
  /** 左側的摘要(幾筆、合計…);手機上會疊在按鈕上方 */
  info?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <>
      {/* 佔位,避免最後一塊內容被固定列蓋住 */}
      <div className="h-28 sm:h-24" aria-hidden />
      <div className="ui-toolbar pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-[var(--ui-sep)]">
        <div className="mx-auto flex max-w-3xl flex-col gap-2 px-4 pt-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          {info ? (
            <div className="min-w-0 text-[13px] text-[var(--ui-ink-2)]">{info}</div>
          ) : (
            <span className="hidden sm:block" />
          )}
          <div className="flex shrink-0 items-center gap-2">{children}</div>
        </div>
      </div>
    </>
  )
}
