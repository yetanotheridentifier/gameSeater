import type { ReactNode } from 'react'
import { primaryButton } from '../ui.ts'

/** The body of a whole-screen state (docs/design/screens/states/): an icon, what happened, one way on. */
export default function StateMessage({
  icon,
  title,
  text,
  action,
  onAction,
}: {
  icon: ReactNode
  title: string
  text: string
  action: string
  onAction: () => void
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-8 text-center">
      <span className="flex size-18 items-center justify-center rounded-full bg-highlight text-accent">{icon}</span>
      <h2 className="mt-2 text-title">{title}</h2>
      <p className="text-callout text-ink-muted">{text}</p>
      <div className="mt-2 w-full max-w-70">
        <button type="button" className={primaryButton} onClick={onAction}>
          {action}
        </button>
      </div>
    </div>
  )
}
