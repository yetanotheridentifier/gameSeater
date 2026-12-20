import { useState } from 'react'
import { Clock } from '../icons.tsx'
import { primaryButton } from '../ui.ts'
import { resumesAt } from './resumesAt.ts'

type Props = {
  /** The title of the screen this stands in for. */
  title: string
  onRetry: () => void
  /** For tests: the time and zone to word the reset time in. */
  now?: Date
  timeZone?: string
}

/** Daily limit reached (docs/design/screens/states/Busy.png): shown in place of the current screen. */
export default function Resting({ title, onRetry, now, timeZone }: Props) {
  const [shownAt] = useState(() => now ?? new Date())
  return (
    <div className="flex h-full flex-col">
      <header className="px-4 pt-[calc(env(safe-area-inset-top)+--spacing(3))]">
        <h1 className="pt-2 pb-4 text-large-title">{title}</h1>
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-8 text-center">
        <span className="flex size-18 items-center justify-center rounded-full bg-highlight text-accent">
          <Clock />
        </span>
        <h2 className="mt-2 text-title">gameSeater is resting</h2>
        <p className="text-callout text-ink-muted">
          {`We hit today's free usage limit. Everything is saved, and it will work again from ${resumesAt(shownAt, timeZone)}.`}
        </p>
        <div className="mt-2 w-full max-w-70">
          <button type="button" className={primaryButton} onClick={onRetry}>
            Try again
          </button>
        </div>
      </div>
    </div>
  )
}
