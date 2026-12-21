import { useState } from 'react'
import { Link, Mark } from '../icons.tsx'
import { primaryButton, textButton, toast } from '../ui.ts'

const screen =
  'flex h-app flex-col px-6 pt-[calc(env(safe-area-inset-top)+--spacing(3))] pb-[calc(env(safe-area-inset-bottom)+--spacing(2))]'

/** S4, Join group: shown only once the server has checked the invite link's code (FR-GR-2). */
export function Join({
  name,
  memberCount,
  onJoin,
  onNotNow,
}: {
  name: string
  memberCount: number
  onJoin: () => Promise<void>
  onNotNow: () => void
}) {
  const [joining, setJoining] = useState(false)
  const [failed, setFailed] = useState(false)

  async function join() {
    setJoining(true)
    setFailed(false)
    try {
      await onJoin()
    } catch {
      setFailed(true)
      setJoining(false)
    }
  }

  return (
    <main className={screen}>
      <div className="flex flex-1 flex-col items-center justify-center gap-4">
        <Mark />
        <h1 className="text-center text-large-title">{name}</h1>
        <p className="text-callout text-ink-muted">
          {memberCount} {memberCount === 1 ? 'member' : 'members'}
        </p>
      </div>
      <div className="flex flex-col gap-4 pb-2">
        {failed && (
          <div role="status" className={toast}>
            Couldn&apos;t join. Try again.
          </div>
        )}
        <button type="button" className={primaryButton} onClick={join} disabled={joining}>
          Join
        </button>
        <button type="button" className={textButton} onClick={onNotNow}>
          Not now
        </button>
      </div>
    </main>
  )
}

/** S16 for an invite link that is rotated, used or wrong: it says nothing about the group. */
export function LinkNotAvailable({ onOk }: { onOk: () => void }) {
  return (
    <main className={screen}>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <span className="text-ink-muted">
          <Link />
        </span>
        <h1 className="text-title">This invite link no longer works</h1>
        <p className="text-callout text-ink-muted">Ask the group admin for a new one.</p>
      </div>
      <div className="pb-2">
        <button type="button" className={primaryButton} onClick={onOk}>
          OK
        </button>
      </div>
    </main>
  )
}
