import type { ReactNode } from 'react'
import { GraduationCap, Warning } from '../icons.tsx'

/** One table, on the organiser's plan and on what members see of it: its game, and a row for each player. */
export default function TableCard({
  number,
  gameName,
  counts,
  yours = false,
  warnings,
  children,
}: {
  number: number
  gameName: string
  /** Its players and the game's best count, as `countsText` words them. */
  counts: string
  /** The viewer's own table (FR-TP-7). */
  yours?: boolean
  warnings: string[]
  /** An `li` for each player. */
  children: ReactNode
}) {
  return (
    <section
      aria-label={`Table ${number}: ${gameName}`}
      className="mb-3 overflow-hidden rounded-md bg-surface"
    >
      <div className={`border-b border-separator pb-2 ${yours ? 'bg-highlight' : ''}`}>
        <div className="flex items-baseline gap-2 px-4 pt-3 pb-1 text-footnote text-ink-muted">
          <span className="font-semibold uppercase">{`Table ${number}`}</span>
          {yours && <span className="font-semibold text-accent">Your table</span>}
          <span className="ml-auto text-right">{counts}</span>
        </div>
        <h2 className="px-4 text-title wrap-anywhere">{gameName}</h2>
        {warnings.map(warning => (
          <p key={warning} className="flex items-center gap-1.5 px-4 pt-2 text-footnote text-warning">
            <span className="flex-none">
              <Warning size={16} />
            </span>
            {warning}
          </p>
        ))}
      </div>
      <ul>{children}</ul>
    </section>
  )
}

/** The inside of a player's row: their name and marks, and what they do at the table at the end. */
export const seatRow = 'flex min-h-touch-min w-full items-center gap-2 px-4 py-1.5 text-left'
export const seatItem = 'border-b border-separator last:border-b-0'

export function SeatName({ name, you, maybe }: { name: string; you: boolean; maybe: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <span className="min-w-0 text-body wrap-anywhere">{name}</span>
      {you && <span className="text-footnote text-ink-muted">You</span>}
      {maybe && <MaybeChip>Maybe · if coming</MaybeChip>}
    </span>
  )
}

export const MaybeChip = ({ children }: { children: string }) => (
  <span className="rounded-sm bg-maybe-tint px-1.5 py-0.5 text-caption font-semibold text-maybe">{children}</span>
)

export const Teaching = () => (
  <span className="flex flex-none items-center gap-1 text-footnote text-ink-muted">
    <GraduationCap size={16} />
    Teaching
  </span>
)
