/**
 * macOS 風格的下拉選單:點按鈕展開毛玻璃浮層,點外面、按 Esc 或選了項目就收起。
 * 用來收納「不常用但不能沒有」的動作,讓主畫面只留重點。
 */
import { useEffect, useRef, useState } from 'react'
import Icon, { type IconName } from './Icon'

export type MenuItem =
  | {
      label: string
      icon?: IconName
      onSelect?: () => void
      /** 有 href 時渲染成另開分頁的連結 */
      href?: string
      disabled?: boolean
      danger?: boolean
      hint?: string
    }
  | 'separator'

export default function Menu({
  trigger,
  triggerClassName,
  label,
  header,
  items,
  align = 'right',
}: {
  trigger: React.ReactNode
  triggerClassName?: string
  /** 給螢幕閱讀器的按鈕名稱 */
  label: string
  /** 選單最上方的固定內容(例如帳號資訊) */
  header?: React.ReactNode
  items: MenuItem[]
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const itemClass = (danger?: boolean) =>
    `flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[14px] transition hover:bg-[var(--ui-accent)] hover:text-white focus-visible:bg-[var(--ui-accent)] focus-visible:text-white focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-inherit ${
      danger ? 'text-[var(--ui-red-strong)]' : ''
    }`

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {open && (
        <div
          role="menu"
          className={`ui-popover ui-anim-pop absolute top-full z-40 mt-2 w-60 p-1.5 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {header && (
            <div className="border-b border-[var(--ui-sep)] px-2.5 pb-2 pt-1.5">{header}</div>
          )}
          <div className={header ? 'pt-1.5' : ''}>
            {items.map((item, i) => {
              if (item === 'separator') {
                return <div key={`sep-${i}`} className="my-1 h-px bg-[var(--ui-sep)]" />
              }
              const body = (
                <>
                  {item.icon && <Icon name={item.icon} size={16} />}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.hint && <span className="text-[12px] opacity-60">{item.hint}</span>}
                  {item.href && <Icon name="external" size={12} className="opacity-60" />}
                </>
              )
              if (item.href && !item.disabled) {
                return (
                  <a
                    key={item.label}
                    role="menuitem"
                    href={item.href}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => setOpen(false)}
                    className={itemClass(item.danger)}
                  >
                    {body}
                  </a>
                )
              }
              return (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false)
                    item.onSelect?.()
                  }}
                  className={itemClass(item.danger)}
                >
                  {body}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
