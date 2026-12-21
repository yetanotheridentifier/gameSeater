import type { NightDetail as Night } from '@gameseater/core'
import { initials } from '../initials.ts'
import ScreenHeader from '../ScreenHeader.tsx'
import { ReplyChip } from './Attendance.tsx'
import { comingCounts } from './nightText.ts'

/** Who's coming: everyone who said Yes, then Maybe. Those who can't make it are counted, not named. */
export default function Attendees({ night, onBack }: { night: Night; onBack: () => void }) {
  const { yes, maybe } = comingCounts(night)
  const counts = [
    `${yes} coming`,
    ...(maybe > 0 ? [`${maybe} maybe`] : []),
    ...(night.declined > 0 ? [`${night.declined} can't make it`] : []),
  ]
  return (
    <div className="flex h-full flex-col">
      <ScreenHeader title="Who's coming" onBack={onBack} />
      <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 pt-4">
        <p className="px-4 text-footnote text-ink-muted">{counts.join(' · ')}</p>
        {night.attendees.length > 0 ? (
          <ul className="mb-4 min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-md bg-surface">
            {night.attendees.map(({ displayName, attendance }, i) => (
              // Two players can share a name, and the night does not say which is which.
              <li
                key={i}
                className="flex min-h-13 items-center gap-3 border-b border-separator px-4 py-2 last:border-b-0"
              >
                <span
                  aria-hidden="true"
                  className="flex size-8 flex-none items-center justify-center rounded-full bg-bg text-footnote font-semibold text-ink-muted"
                >
                  {initials(displayName)}
                </span>
                <span className="min-w-0 flex-1 text-body wrap-anywhere">{displayName}</span>
                <ReplyChip reply={attendance} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-auto text-body text-ink-muted">Nobody has said they are coming yet.</p>
        )}
      </div>
    </div>
  )
}
