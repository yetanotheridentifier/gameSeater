import type { Reply } from '@gameseater/core'
import type { ReactNode } from 'react'
import { Check, Cross, Help } from '../icons.tsx'

/** How each reply looks: its button when chosen, and its chip. An icon and a word, never colour alone. */
const REPLIES: Record<Reply, { label: string; icon: (size: number) => ReactNode; chosen: string; chip: string }> = {
  yes: {
    label: 'Yes',
    icon: size => <Check size={size} />,
    chosen: 'border-2 border-accent bg-accent text-on-accent',
    chip: 'bg-accent text-on-accent',
  },
  maybe: {
    label: 'Maybe',
    icon: size => <Help size={size} />,
    chosen: 'border-2 border-maybe bg-maybe-tint text-maybe',
    chip: 'bg-maybe-tint text-maybe',
  },
  no: {
    label: 'No',
    icon: size => <Cross size={size} />,
    chosen: 'border-2 border-ink-muted bg-separator/45 text-ink',
    chip: 'border border-control-border text-ink-muted',
  },
}

/** Yes, Maybe or No (FR-RP-1, FR-DP-2). None is chosen before the player replies. */
export function AttendanceControl({
  value,
  onSelect,
  label = 'Your attendance',
}: {
  value: Reply | null
  onSelect: (reply: Reply) => void
  /** What the choice is about: attendance, or a date's answer (FR-DP-2). */
  label?: string
}) {
  return (
    <div role="group" aria-label={label} className="grid shrink-0 grid-cols-3 gap-2">
      {(['yes', 'maybe', 'no'] as const).map(reply => {
        const { label, icon, chosen } = REPLIES[reply]
        return (
          <button
            key={reply}
            type="button"
            aria-pressed={reply === value}
            onClick={() => onSelect(reply)}
            className={`flex h-touch-min items-center justify-center gap-1 rounded-sm text-callout font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${reply === value ? chosen : 'border border-control-border bg-surface text-ink-muted'}`}
          >
            {icon(20)}
            {label}
          </button>
        )
      })}
    </div>
  )
}

/** A reply as a small label, on a night in the list and beside a name. */
export function ReplyChip({ reply }: { reply: Reply }) {
  const { label, icon, chip } = REPLIES[reply]
  return (
    <span className={`inline-flex flex-none items-center gap-1 rounded-sm px-2 py-0.5 text-footnote font-semibold ${chip}`}>
      {icon(14)}
      {label}
    </span>
  )
}
