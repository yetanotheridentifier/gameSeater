import { nightTime, type GroupSummary, type NightList, type NightSummary } from '@gameseater/core'
import { useEffect, useState } from 'react'
import type { Api } from '../api.ts'
import { Ban, Calendar } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import { primaryButton, toast } from '../ui.ts'
import { ReplyChip } from './Attendance.tsx'
import NightDetail from './NightDetail.tsx'
import NightForm from './NightForm.tsx'
import { plural } from '../tables/planText.ts'
import { nightWhen, timeIn } from './nightText.ts'

export type NightsApi = Pick<
  Api,
  | 'listGroups'
  | 'listNights'
  | 'getNight'
  | 'createNight'
  | 'editNight'
  | 'replaceDateOptions'
  | 'saveDateAnswers'
  | 'pickDate'
  | 'cancelNight'
  | 'deleteNight'
  | 'listLocations'
  | 'listGameNames'
  | 'suggestGame'
  | 'editGame'
  | 'withdrawGame'
  | 'getMyResponse'
  | 'saveMyResponse'
  | 'lockNight'
  | 'getResponses'
  | 'getPlanning'
  | 'savePlan'
  | 'getPlan'
>

type Props = {
  player: StoredPlayer
  api: NightsApi
  /** The night a share link names, opened straight away; `invalid` for a link that names none. */
  openNightId?: string | undefined
}

/** S5, the night list, and the screens it opens: S6 Night and S7 New night. */
export default function Nights({ player, api, openNightId }: Props) {
  const { id, secret } = player
  const [open, setOpen] = useState<string | undefined>(openNightId)
  const [which, setWhich] = useState<NightList>('upcoming')
  const [loaded, setLoaded] = useState<{ which: NightList; nights: NightSummary[] } | null>(null)
  const [groups, setGroups] = useState<GroupSummary[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [creating, setCreating] = useState(false)

  // Loads the list whenever it comes into view: on opening, on switching, and on coming back to it.
  useEffect(() => {
    if (open !== undefined) return
    const credentials = { id, secret }
    let current = true
    Promise.all([api.listNights(credentials, which), api.listGroups(credentials)]).then(
      ([nights, playersGroups]) => {
        if (!current) return
        setFailed(false)
        setLoaded({ which, nights })
        setGroups(playersGroups)
      },
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [api, id, secret, which, open])

  if (open !== undefined) {
    return <NightDetail player={player} nightId={open} api={api} onBack={() => setOpen(undefined)} />
  }

  const nights = loaded?.which === which ? loaded.nights : null

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-col gap-3 px-4 pt-[calc(env(safe-area-inset-top)+--spacing(3))]">
        <h1 className="pt-2 text-large-title">Nights</h1>
        <div role="group" aria-label="Show" className="flex gap-1 rounded-md bg-separator/45 p-1">
          <Segment label="Upcoming" selected={which === 'upcoming'} onSelect={() => setWhich('upcoming')} />
          <Segment label="Past" selected={which === 'past'} onSelect={() => setWhich('past')} />
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col px-4 pt-4">
        {failed && (
          <div role="status" className={toast}>
            Couldn&apos;t load your nights. Check your connection.
          </div>
        )}
        {nights && nights.length > 0 && (
          <ul className="mb-4 min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-md bg-surface">
            {nights.map(night => (
              <li key={night.id} className="border-b border-separator last:border-b-0">
                <NightRow night={night} upcoming={which === 'upcoming'} onOpen={() => setOpen(night.id)} />
              </li>
            ))}
          </ul>
        )}
        {nights && nights.length === 0 && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-ink-muted">
            <Calendar size={40} />
            <p className="text-body">
              {groups?.length === 0
                ? "You're not in a group yet. Open an invite link from your group, or create one."
                : which === 'past'
                  ? 'No past nights.'
                  : 'No nights planned yet.'}
            </p>
          </div>
        )}
        {which === 'past' && nights && (
          <p className="mb-4 text-center text-footnote text-ink-muted">Past nights are kept for 3 months.</p>
        )}
      </div>
      {which === 'upcoming' && groups?.length !== 0 && (
        <div className="border-t border-separator bg-surface px-4 py-2">
          <button type="button" className={primaryButton} disabled={!groups} onClick={() => setCreating(true)}>
            New night
          </button>
        </div>
      )}
      {creating && groups && (
        <NightForm
          title="New night"
          action="Create"
          groups={groups}
          player={player}
          api={api}
          onCancel={() => setCreating(false)}
          onSubmit={async (groupId, night) => {
            const created = await api.createNight({ id, secret }, groupId, night)
            setCreating(false)
            setOpen(created.id)
          }}
        />
      )}
    </div>
  )
}

function Segment({ label, selected, onSelect }: { label: string; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`min-h-9 flex-1 rounded-sm text-callout font-semibold focus-visible:outline-2 focus-visible:outline-focus ${selected ? 'bg-surface-raised text-ink shadow-sm' : 'text-ink-muted'}`}
    >
      {label}
    </button>
  )
}

/**
 * A night, with the player's own reply, or Reply where they can still give one. A night finding a date has
 * no day to show, so its number of dates stands in for it, and it reads "No date picked" once it is past.
 */
function NightRow({ night, upcoming, onOpen }: { night: NightSummary; upcoming: boolean; onOpen: () => void }) {
  const { weekday, day, month, ...when } = nightWhen(night)
  const time = timeIn(when)
  const finding = night.startsAt === null
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-18 w-full items-center gap-3 px-4 py-3 text-left text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
    >
      {finding ? (
        <span className="flex w-12 flex-none flex-col items-center gap-1 text-ink-muted">
          <Calendar size={22} />
          <span className="text-caption font-semibold whitespace-nowrap">{plural(night.dateOptionCount, 'date')}</span>
        </span>
      ) : (
        <span className="flex w-12 flex-none flex-col items-center">
          <span className="text-caption font-semibold text-ink-muted uppercase">{weekday}</span>
          <span className="text-title font-bold">{day}</span>
          <span className="text-caption font-normal text-ink-muted">{month}</span>
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-headline">{night.groupName}</span>
        <span className="block truncate text-footnote text-ink-muted">
          {finding ? findingText(night, upcoming) : `${time} · ${night.location}`}
        </span>
      </span>
      {night.status === 'cancelled' ? (
        <span className="inline-flex items-center gap-1 rounded-sm border border-warning px-2 py-0.5 text-footnote font-semibold text-warning">
          <Ban size={14} />
          Cancelled
        </span>
      ) : night.myAttendance ? (
        <ReplyChip reply={night.myAttendance} />
      ) : (
        upcoming &&
        (night.status === 'open' || (night.status === 'finding_date' && night.answeredAnyDate === false)) && (
          <span className="text-footnote font-semibold text-accent">Reply</span>
        )
      )}
    </button>
  )
}

/** The line under a night finding a date: "Find a date · from Sun 11 Jan", or "No date picked" once past. */
function findingText({ earliestOptionAt, timeZone }: NightSummary, upcoming: boolean): string {
  if (!upcoming) return 'No date picked'
  return earliestOptionAt ? `Find a date · from ${nightTime(earliestOptionAt, timeZone).date}` : 'Find a date'
}
