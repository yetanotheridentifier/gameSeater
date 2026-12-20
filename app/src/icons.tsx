/**
 * The icons the screens use: Lucide outline glyphs at 24px with a 2px stroke in the current text
 * colour (docs/design/design-system.md, Controls), and the gameSeater mark. All decorative: the text
 * beside each one says what it means.
 */
import type { ReactNode } from 'react'

function Icon({ size = 24, className, children }: { size?: number; className?: string; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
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

export const Clock = () => (
  <Icon size={36}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Icon>
)

export const Trash = () => (
  <Icon>
    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
  </Icon>
)

export const Calendar = () => (
  <Icon>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </Icon>
)

export const Users = () => (
  <Icon>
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
