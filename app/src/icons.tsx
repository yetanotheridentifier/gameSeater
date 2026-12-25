/**
 * The icons the screens use: Lucide outline glyphs at 24px with a 2px stroke in the current text
 * colour (docs/design/design-system.md, Controls), and the gameSeater mark. All decorative: the text
 * beside each one says what it means.
 */
import type { ReactNode } from 'react'

type IconProps = {
  size?: number | undefined
  strokeWidth?: number | undefined
  className?: string | undefined
  children: ReactNode
}

function Icon({ size = 24, strokeWidth = 2, className, children }: IconProps) {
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
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  )
}

export const ChevronRight = ({ className }: { className?: string }) => (
  <Icon size={20} className={className}>
    <path d="m9 18 6-6-6-6" />
  </Icon>
)

export const Info = ({ className }: { className?: string }) => (
  <Icon size={20} className={className}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4M12 8h.01" />
  </Icon>
)

export const Clock = ({ size }: { size: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Icon>
)

/** The Lucide globe: a time zone. */
export const Globe = ({ size }: { size: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18" />
    <path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18" />
  </Icon>
)

/** A circle with a bar: cancelled. */
export const Ban = ({ size = 20 }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="10" />
    <path d="m5 5 14 14" />
  </Icon>
)

export const Pin = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z" />
    <circle cx="12" cy="9" r="2.5" />
  </Icon>
)

export const Pencil = () => (
  <Icon>
    <path d="M4 20h4L19 9l-4-4L4 16v4z" />
  </Icon>
)

export const Trash = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
  </Icon>
)

export const Calendar = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </Icon>
)

/** A die showing five. */
export const Dice = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <rect x="3" y="3" width="18" height="18" rx="4" />
    <path d="M8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01" />
  </Icon>
)

export const Minus = () => (
  <Icon size={20}>
    <path d="M5 12h14" />
  </Icon>
)

export const Plus = () => (
  <Icon size={20}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
)

export const Users = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="9" cy="8" r="4" />
    <path d="M2 21c0-4 3-6 7-6s7 2 7 6" />
    <path d="M16 4a4 4 0 0 1 0 8M22 21c0-3-2-5-4-6" />
  </Icon>
)

export const User = () => (
  <Icon>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
  </Icon>
)

export const ChevronLeft = () => (
  <Icon>
    <path d="m15 18-6-6 6-6" />
  </Icon>
)

export const ChevronUp = () => (
  <Icon size={20}>
    <path d="m18 15-6-6-6 6" />
  </Icon>
)

export const ChevronDown = () => (
  <Icon size={20}>
    <path d="m6 9 6 6 6-6" />
  </Icon>
)

/** Drawn a little heavier than the rest, as the designs do. */
export const Check = ({ size, strokeWidth = 2.5 }: { size: number; strokeWidth?: number }) => (
  <Icon size={size} strokeWidth={strokeWidth}>
    <path d="M20 6 9 17l-5-5" />
  </Icon>
)

export const Help = ({ size }: { size: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="10" />
    <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" />
    <path d="M12 17h.01" />
  </Icon>
)

export const Cross = ({ size }: { size: number }) => (
  <Icon size={size}>
    <path d="M18 6 6 18M6 6l12 12" />
  </Icon>
)

export const CirclePlus = () => (
  <Icon>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 8v8M8 12h8" />
  </Icon>
)

export const CircleMinus = () => (
  <Icon size={20}>
    <circle cx="12" cy="12" r="10" />
    <path d="M8 12h8" />
  </Icon>
)

/** Six dots: drag to reorder. */
export const Grip = () => (
  <Icon>
    {[6, 12, 18].flatMap(y => [9, 15].map(x => <circle key={`${x} ${y}`} cx={x} cy={y} r="1" />))}
  </Icon>
)

export const Lock = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </Icon>
)

/** Table planning. */
export const TableTop = () => (
  <Icon>
    <rect x="3" y="8" width="18" height="8" rx="2" />
    <path d="M7 16v4M17 16v4" />
  </Icon>
)

/** Can teach. */
export const GraduationCap = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M22 10 12 5 2 10l10 5 10-5z" />
    <path d="M6 12v5c3 2 9 2 12 0v-5" />
  </Icon>
)

export const Warning = ({ size = 20 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M12 3 2 20h20L12 3z" />
    <path d="M12 10v4M12 17h.01" />
  </Icon>
)

export const Share = () => (
  <Icon>
    <path d="M4 12v8h16v-8" />
    <path d="M12 3v13" />
    <path d="m7 8 5-5 5 5" />
  </Icon>
)

export const Copy = () => (
  <Icon>
    <rect width="14" height="14" x="8" y="8" rx="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </Icon>
)

export const Rotate = () => (
  <Icon>
    <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
    <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
    <path d="M21 3v5h-5M3 21v-5h5" />
  </Icon>
)

export const LogOut = () => (
  <Icon size={20}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <path d="m16 17 5-5-5-5M21 12H9" />
  </Icon>
)

export const Crown = () => (
  <Icon>
    <path d="m3 7 4 4 5-6 5 6 4-4-2 12H5L3 7z" />
  </Icon>
)

export const UserX = () => (
  <Icon>
    <circle cx="9" cy="8" r="4" />
    <path d="M2 21c0-4 3-6 7-6s7 2 7 6" />
    <path d="m17 8 4 4M21 8l-4 4" />
  </Icon>
)

export const Link = ({ size = 40 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
    <path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
  </Icon>
)

/** The mark on the welcome screen: a table with six seats, one of them taken. */
export const Mark = () => (
  <svg width={72} height={72} viewBox="0 0 72 72" aria-hidden="true">
    <rect x="18" y="24" width="36" height="24" rx="6" className="fill-ink" />
    <circle cx="27" cy="14" r="5" className="fill-accent" />
    <circle cx="45" cy="14" r="5" className="fill-accent" />
    <circle cx="27" cy="58" r="5" className="fill-accent" />
    <circle cx="45" cy="58" r="5" className="fill-maybe" />
    <circle cx="8" cy="36" r="5" className="fill-accent" />
    <circle cx="64" cy="36" r="5" className="fill-accent" />
  </svg>
)

/** Best for me: a star, filled once it is the player's pick. */
export const Star = ({ size = 18, filled = false }: { size?: number; filled?: boolean }) => (
  <Icon size={size}>
    <path
      fill={filled ? 'currentColor' : 'none'}
      d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"
    />
  </Icon>
)
