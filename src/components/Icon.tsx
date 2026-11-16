/**
 * 線條圖示(SF Symbols 風格:圓端點、1.7 線寬)。
 * 用文字顏色上色(currentColor),尺寸由 size 控制。
 */
type IconName =
  | 'camera'
  | 'photo'
  | 'tray'
  | 'check'
  | 'checkCircle'
  | 'warning'
  | 'xmark'
  | 'chevronDown'
  | 'chevronLeft'
  | 'chevronRight'
  | 'download'
  | 'sparkles'
  | 'trash'
  | 'refresh'
  | 'plus'
  | 'table'
  | 'folder'
  | 'gear'
  | 'doc'
  | 'key'
  | 'help'
  | 'logout'
  | 'external'
  | 'more'
  | 'arrowRight'
  | 'building'
  | 'calendar'

const PATHS: Record<IconName, React.ReactNode> = {
  camera: (
    <>
      <path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h1.3a1 1 0 0 0 .83-.45l.74-1.1A1 1 0 0 1 9.2 4h5.6a1 1 0 0 1 .83.45l.74 1.1a1 1 0 0 0 .83.45h1.3A2.5 2.5 0 0 1 21 8.5v8A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5z" />
      <circle cx="12" cy="12.5" r="3.5" />
    </>
  ),
  photo: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="3" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m4 17 4.6-4.6a1.5 1.5 0 0 1 2.1 0L15 16.7M13.5 15.2l1.9-1.9a1.5 1.5 0 0 1 2.1 0L20.5 16" />
    </>
  ),
  tray: (
    <>
      <path d="M12 3.5v9.5M8.5 9.5 12 13l3.5-3.5" />
      <path d="M3.5 14.5 5.6 7.4A2 2 0 0 1 7.5 6H8M20.5 14.5l-2.1-7.1A2 2 0 0 0 16.5 6H16" />
      <path d="M3.5 14.5h4.2a1 1 0 0 1 .9.6l.3.8a1 1 0 0 0 .9.6h4.4a1 1 0 0 0 .9-.6l.3-.8a1 1 0 0 1 .9-.6h4.2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  checkCircle: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.3 2.8 2.8L16 9.6" />
    </>
  ),
  warning: (
    <>
      <path d="M10.3 4.3 2.9 17.2A2 2 0 0 0 4.6 20.2h14.8a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z" />
      <path d="M12 9.5v4.2M12 16.8v.1" />
    </>
  ),
  xmark: <path d="m6 6 12 12M18 6 6 18" />,
  chevronDown: <path d="m6 9.5 6 6 6-6" />,
  chevronLeft: <path d="m14.5 6-6 6 6 6" />,
  chevronRight: <path d="m9.5 6 6 6-6 6" />,
  download: (
    <>
      <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" />
      <path d="M4.5 17v1.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V17" />
    </>
  ),
  sparkles: (
    <>
      <path d="M10 4.5 11.4 9a2 2 0 0 0 1.3 1.3L17 11.7l-4.3 1.4a2 2 0 0 0-1.3 1.3L10 18.9l-1.4-4.5a2 2 0 0 0-1.3-1.3L3 11.7l4.3-1.4A2 2 0 0 0 8.6 9z" />
      <path d="M18.5 3v3.5M16.75 4.75h3.5M19 17v3M17.5 18.5h3" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2" />
      <path d="m6.5 7 .8 11.2a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8L17.5 7M10 11v5M14 11v5" />
    </>
  ),
  refresh: (
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5" />
      <path d="M19.8 4.2v4.3h-4.3" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  table: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10" />
    </>
  ),
  folder: (
    <path d="M3.5 7.5a2 2 0 0 1 2-2h3.6a2 2 0 0 1 1.5.7l.9 1a2 2 0 0 0 1.5.8h5.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2.2M12 18.3v2.2M20.5 12h-2.2M5.7 12H3.5M18 6l-1.6 1.6M7.6 16.4 6 18M18 18l-1.6-1.6M7.6 7.6 6 6" />
    </>
  ),
  doc: (
    <>
      <path d="M7 3.5h6.5L18.5 8.5v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z" />
      <path d="M13.5 3.5v5h5M8.5 13h7M8.5 16.5h5" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15.5" r="4" />
      <path d="m11 12.5 8.5-8.5M16 7.5l2.5 2.5M13.5 10l2 2" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1 1-1.1 1.8M12 16.8v.1" />
    </>
  ),
  logout: (
    <>
      <path d="M14 4.5h3.5a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H14" />
      <path d="M10 8 6 12l4 4M6 12h9.5" />
    </>
  ),
  external: <path d="M9 6h9v9M18 6 7 17" />,
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  building: (
    <>
      <path d="M5 20.5v-15a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v15M15 10.5h3a1 1 0 0 1 1 1v9M3.5 20.5h17" />
      <path d="M8.5 8.5h3M8.5 12h3M8.5 15.5h3" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5.5" width="17" height="14.5" rx="2.5" />
      <path d="M3.5 10h17M8 3.5v4M16 3.5v4" />
    </>
  ),
}

export type { IconName }

export default function Icon({
  name,
  size = 18,
  className,
  strokeWidth = 1.7,
}: {
  name: IconName
  size?: number
  className?: string
  strokeWidth?: number
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`shrink-0 ${className ?? ''}`}
    >
      {PATHS[name]}
    </svg>
  )
}
