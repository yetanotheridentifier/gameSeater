import { useState } from 'react'
import { Clock } from '../icons.tsx'
import { resumesAt } from './resumesAt.ts'
import StateMessage from './StateMessage.tsx'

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
      <StateMessage
        icon={<Clock size={36} />}
        title="gameSeater is resting"
        text={`We hit today's free usage limit. Everything is saved, and it will work again from ${resumesAt(shownAt, timeZone)}.`}
        action="Try again"
        onAction={onRetry}
      />
    </div>
  )
}
