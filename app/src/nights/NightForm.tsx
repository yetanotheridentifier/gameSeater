import {
  API_LIMITS,
  DATE_POLL_LIMITS,
  locationSchema,
  nightTime,
  type CreateNightBody,
  type GroupSummary,
  type NightDetail,
} from '@gameseater/core'
import { useId, useState, type ReactNode } from 'react'
import { FormSheet } from '../dialogs.tsx'
import { Calendar, CircleMinus, CirclePlus, Clock, Pin, Users, Warning } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import { textField, toast } from '../ui.ts'
import { CheckRow } from './DatePoll.tsx'
import type { NightsApi } from './Nights.tsx'
import { optionLabel, optionText } from './nightText.ts'
import Offers from './Offers.tsx'
import { useTypeAhead } from './useTypeAhead.ts'

type Props = {
  title: string
  action: string
  /** The groups to choose from, for a new night. */
  groups?: GroupSummary[]
  /** The night being edited; its group cannot change. */
  night?: NightDetail
  player: StoredPlayer
  /** For the group's past locations that start with what is typed (FR-GN-2). */
  api: Pick<NightsApi, 'listLocations'>
  onCancel: () => void
  /** Saves the night. For a new one, every attempt carries the same ID, so a retry makes no second night. */
  onSubmit: (groupId: string, night: CreateNightBody) => Promise<void>
  /** What sits at the foot of the sheet, such as Cancel night. */
  children?: ReactNode
}

const pad = (n: number) => String(n).padStart(2, '0')

/** A moment as the date and time inputs hold it, in the device's own zone. */
function toInputs(moment: Date): { date: string; time: string } {
  return {
    date: `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}`,
    time: `${pad(moment.getHours())}:${pad(moment.getMinutes())}`,
  }
}

/** Tomorrow at 19:00: a start that is always still to come. */
function defaultStart(): Date {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 19)
}

/** One date option the form holds: the ID it keeps if it stays (FR-DP-5) and when the night would start. */
type DateChoice = { id: string; startsAt: string }

/**
 * S7, New night and Edit night: group, date and start as rows with the phone's own pickers, and the place.
 * A new night may instead Find a date: a list of 2 to 8 dates for the group to answer, with the place
 * optional until one is picked (FR-DP-1). A night still finding a date is edited as that list (FR-DP-5).
 */
export default function NightForm({
  title,
  action,
  groups,
  night,
  player,
  api,
  onCancel,
  onSubmit,
  children,
}: Props) {
  // The time a start is judged against, read again each time the date or start changes.
  const [now, setNow] = useState(() => Date.now())
  const [id]= useState(() => night?.id ?? crypto.randomUUID())
  const [groupId, setGroupId] = useState(night?.groupId ?? groups?.[0]?.id ?? '')
  const [initial] = useState(() => toInputs(night?.startsAt ? new Date(night.startsAt) : defaultStart()))
  const [date, setDate] = useState(initial.date)
  const [time, setTime] = useState(initial.time)
  const [location, setLocation] = useState(night?.location ?? '')
  const [finding, setFinding] = useState(night?.status === 'finding_date')
  const [initialDates] = useState<DateChoice[]>(() => night?.dateOptions.map(({ id, startsAt }) => ({ id, startsAt })) ?? [])
  const [dates, setDates] = useState(initialDates)
  const [hosting, setHosting] = useState(night?.hosting === true)
  const pastLocations = useTypeAhead(api.listLocations, player, groupId)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const locationId = useId()
  const hintId = useId()

  const unmoved = date === initial.date && time === initial.time
  const start = night?.startsAt && unmoved ? new Date(night.startsAt) : new Date(`${date}T${time}`)
  const valid = !Number.isNaN(start.getTime())
  const startsAt = valid ? start.toISOString() : ''
  // A night that has started can keep its start, so its place can still be corrected.
  const passed = valid && start.getTime() <= now && !(night && unmoved)
  const parsedLocation = locationSchema.safeParse(location)
  const datesChanged = dates.length !== initialDates.length || dates.some(({ id }, i) => id !== initialDates[i]?.id)
  const placeChanged = parsedLocation.success && parsedLocation.data !== night?.location
  const hostingChanged = hosting !== (night?.hosting === true)
  const changed = !night || (finding ? datesChanged || placeChanged || hostingChanged : !unmoved || placeChanged)
  // A date poll's place is optional, but if something is typed it has to be a place.
  const placeOk = finding ? location.trim() === '' || parsedLocation.success : parsedLocation.success
  const datesOk = !finding || (dates.length >= DATE_POLL_LIMITS.optionsMin && dates.length <= DATE_POLL_LIMITS.optionsMax)
  const canSubmit = (finding || (valid && !passed)) && placeOk && datesOk && changed && !!groupId && !saving
  const shown = valid ? nightTime(startsAt) : null

  async function submit() {
    if (!placeOk) return
    setSaving(true)
    setFailed(false)
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    try {
      if (finding) {
        const dateOptions = [...dates].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        await onSubmit(groupId, {
          id,
          timeZone,
          dateOptions,
          ...(parsedLocation.success ? { location: parsedLocation.data } : {}),
          // Off when left out, so a poll that never had it on is sent as before.
          ...(hosting || night?.hosting ? { hosting } : {}),
        })
      } else if (parsedLocation.success) {
        await onSubmit(groupId, { id, startsAt, timeZone, location: parsedLocation.data })
      }
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }

  return (
    <FormSheet title={title} action={action} canSubmit={canSubmit} onCancel={onCancel} onSubmit={submit}>
      <div className="flex min-h-0 flex-1 flex-col gap-6 px-4 pt-6 pb-[calc(env(safe-area-inset-bottom)+--spacing(2))]">
        {groups && (
          <div className="shrink-0 overflow-hidden rounded-md bg-surface">
            <PickerRow
              icon={<Users size={20} />}
              label="Group"
              value={groups.find(group => group.id === groupId)?.name ?? ''}
            >
              <select
                aria-label="Group"
                value={groupId}
                className={picker}
                onChange={event => setGroupId(event.target.value)}
              >
                {groups.map(group => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
            </PickerRow>
          </div>
        )}
        {!night && (
          <div
            role="radiogroup"
            aria-label="When"
            className="flex shrink-0 gap-1 rounded-md bg-separator/45 p-1"
          >
            {([false, true] as const).map(find => (
              <button
                key={String(find)}
                type="button"
                role="radio"
                aria-checked={finding === find}
                onClick={() => setFinding(find)}
                className={`min-h-10 flex-1 rounded-sm text-callout font-semibold focus-visible:outline-2 focus-visible:outline-focus ${finding === find ? 'bg-surface-raised text-ink shadow-sm' : 'text-ink-muted'}`}
              >
                {find ? 'Find a date' : 'Set a date'}
              </button>
            ))}
          </div>
        )}
        {finding ? (
          <>
            <DateList dates={dates} onChange={setDates} />
            <div className="shrink-0 rounded-md bg-surface px-4 py-1">
              <CheckRow
                label="I can host"
                hint="Members can offer to host a date."
                checked={hosting}
                onChange={setHosting}
              />
            </div>
          </>
        ) : (
        <div className="shrink-0 overflow-hidden rounded-md bg-surface">
          <PickerRow icon={<Calendar size={20} />} label="Date" value={shown?.date ?? ''}>
            <input
              type="date"
              aria-label="Date"
              required
              value={date}
              className={picker}
              onClick={openPicker}
              onChange={event => {
                setDate(event.target.value)
                setNow(Date.now())
              }}
            />
          </PickerRow>
          <TimeRow
            value={time}
            onChange={value => {
              setTime(value)
              setNow(Date.now())
            }}
          />
        </div>
        )}
        {passed && !finding && (
          <p role="status" className="flex items-center gap-2 text-callout text-warning">
            <Warning />
            Choose a time that is still to come.
          </p>
        )}
        <div className="flex min-h-0 flex-col gap-2">
          <label htmlFor={locationId} className="text-callout font-semibold">
            Location
          </label>
          <input
            id={locationId}
            type="text"
            value={location}
            maxLength={API_LIMITS.textFieldMax}
            placeholder="Venue, or e.g. Jim's"
            autoComplete="off"
            aria-describedby={hintId}
            onChange={event => {
              setLocation(event.target.value)
              pastLocations.type(event.target.value)
            }}
            className={`${textField} shrink-0 border-control-border`}
          />
          <Offers
            label="Previous locations"
            icon={<Pin />}
            offers={pastLocations.offers}
            className="min-h-0"
            onPick={place => {
              setLocation(place)
              pastLocations.close()
            }}
          />
          <p id={hintId} className="text-footnote text-ink-muted">
            {finding ? "Optional until the date is picked. Don't enter a home address." : "Don't enter a home address."}
          </p>
        </div>
        {failed && (
          <div role="status" className={toast}>
            Couldn&apos;t save. Your changes are still here.
          </div>
        )}
        {children && <div className="mt-auto flex shrink-0 flex-col gap-2">{children}</div>}
      </div>
    </FormSheet>
  )
}

/** A native control laid invisibly over its row, so a tap anywhere on the row opens the phone's picker. */
const picker = 'absolute inset-0 size-full cursor-pointer appearance-none opacity-0'

/** Opens the picker on a click anywhere in a date or time input; browsers otherwise want the small icon. */
function openPicker(event: { currentTarget: HTMLInputElement }) {
  try {
    event.currentTarget.showPicker()
  } catch {
    // Not supported here, or not allowed: the input still takes typing.
  }
}

/** One row of the form: what it is, the chosen value, and the control over the top of both. */
function PickerRow({
  icon,
  label,
  value,
  children,
}: {
  icon: ReactNode
  label: string
  value: string
  children: ReactNode
}) {
  return (
    <div className="relative flex min-h-13 items-center gap-3 border-b border-separator px-4 py-2 last:border-b-0 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-focus">
      <span aria-hidden="true" className="text-ink-muted">
        {icon}
      </span>
      <span aria-hidden="true" className="flex-1 text-body text-ink">
        {label}
      </span>
      <span aria-hidden="true" className="min-w-0 truncate text-body text-accent">
        {value}
      </span>
      {children}
    </div>
  )
}

const HOURS = Array.from({ length: 24 }, (_, i) => pad(i))
const MINUTES = Array.from({ length: 12 }, (_, i) => pad(i * 5))

const timeSelect =
  'h-touch-min rounded-sm bg-separator/45 px-3 text-body text-accent focus-visible:outline-2 focus-visible:outline-focus'

/**
 * The start of a night as an hour (00 to 23) and a minute in steps of 5, 24-hour (NFR-12). Two selects, not
 * a time input, because iOS Safari ignores `step` on a time input (WebKit bug 215090). A start that is
 * already off the 5-minute marks, such as an existing night's, shows its own minute as an extra option for
 * as long as it is the chosen one; picking another minute moves it onto a mark.
 */
function TimeRow({ value, onChange }: { value: string; onChange: (time: string) => void }) {
  const labelId = useId()
  const [hour = '', minute = ''] = value.split(':')
  const minutes = MINUTES.includes(minute) || minute === '' ? MINUTES : [...MINUTES, minute].sort()
  return (
    <div className="relative flex min-h-13 items-center gap-3 border-b border-separator px-4 py-2 last:border-b-0">
      <span aria-hidden="true" className="text-ink-muted">
        <Clock size={20} />
      </span>
      <span id={labelId} className="flex-1 text-body text-ink">
        Start
      </span>
      <div role="group" aria-labelledby={labelId} className="flex items-center gap-1">
        <select
          aria-label="Start hour"
          required
          value={hour}
          className={timeSelect}
          onChange={event => onChange(`${event.target.value}:${minute}`)}
        >
          {HOURS.map(h => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
        <span aria-hidden="true" className="text-body text-ink-muted">
          :
        </span>
        <select
          aria-label="Start minute"
          required
          value={minute}
          className={timeSelect}
          onChange={event => onChange(`${hour}:${event.target.value}`)}
        >
          {minutes.map(m => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

/**
 * The dates of a night finding a date (FR-DP-1, FR-DP-5), soonest first: each can be removed, and one is
 * added at a time with the phone's own pickers. An option is never edited in place, so an answer never
 * moves to a different time.
 */
function DateList({ dates, onChange }: { dates: DateChoice[]; onChange: (dates: DateChoice[]) => void }) {
  const [adding, setAdding] = useState<{ date: string; time: string; now: number } | null>(null)
  const sorted = [...dates].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  const draft = adding ? new Date(`${adding.date}T${adding.time}`) : null
  const valid = draft !== null && !Number.isNaN(draft.getTime())
  const startsAt = valid ? draft.toISOString() : ''
  const passed = valid && draft.getTime() <= adding!.now
  const repeated = valid && dates.some(date => date.startsAt === startsAt)
  const shown = valid ? nightTime(startsAt) : null

  return (
    <div className="flex shrink-0 flex-col">
      <h3 className="px-4 pb-2 text-footnote tracking-[0.02em] text-ink-muted uppercase">{`Dates · ${dates.length}`}</h3>
      <div className="overflow-hidden rounded-md bg-surface">
        {sorted.map(({ id, startsAt: start }) => (
          <div key={id} className="flex min-h-13 items-center gap-3 border-b border-separator py-0.5 pr-1 pl-4">
            <span aria-hidden="true" className="text-ink-muted">
              <Calendar size={20} />
            </span>
            <span className="min-w-0 flex-1 text-body">{optionText(start)}</span>
            <button
              type="button"
              aria-label={`Remove ${optionLabel(start)}`}
              className="flex size-touch-min items-center justify-center text-ink-muted focus-visible:outline-2 focus-visible:outline-focus"
              onClick={() => onChange(dates.filter(date => date.id !== id))}
            >
              <CircleMinus />
            </button>
          </div>
        ))}
        {adding ? (
          <>
            <PickerRow icon={<Calendar size={20} />} label="Date" value={shown?.date ?? ''}>
              <input
                type="date"
                aria-label="Date"
                required
                value={adding.date}
                className={picker}
                onClick={openPicker}
                onChange={event => setAdding({ ...adding, date: event.target.value, now: Date.now() })}
              />
            </PickerRow>
            <TimeRow value={adding.time} onChange={time => setAdding({ ...adding, time, now: Date.now() })} />
            <div className="flex">
              <button type="button" className={addAction} onClick={() => setAdding(null)}>
                Cancel date
              </button>
              <button
                type="button"
                disabled={!valid || passed || repeated}
                className={`${addAction} font-semibold`}
                onClick={() => {
                  onChange([...dates, { id: crypto.randomUUID(), startsAt }])
                  setAdding(null)
                }}
              >
                Add
              </button>
            </div>
          </>
        ) : (
          dates.length < DATE_POLL_LIMITS.optionsMax && (
            <button
              type="button"
              className="flex min-h-13 w-full items-center gap-3 px-4 py-2 text-left text-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
              onClick={() => setAdding({ ...defaultAdding(dates), now: Date.now() })}
            >
              <CirclePlus />
              <span className="flex-1 text-body">Add date</span>
            </button>
          )
        )}
      </div>
      {passed && (
        <p role="status" className="flex items-center gap-2 px-4 pt-2 text-callout text-warning">
          <Warning />
          Choose a time that is still to come.
        </p>
      )}
      {repeated && (
        <p role="status" className="flex items-center gap-2 px-4 pt-2 text-callout text-warning">
          <Warning />
          That date is already in the list.
        </p>
      )}
    </div>
  )
}

const addAction =
  'flex min-h-touch-min flex-1 items-center justify-center border-t border-separator text-body text-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:opacity-50'

/** The inputs of a date about to be added: the day after the latest date in the list, or tomorrow, at 19:00. */
function defaultAdding(dates: DateChoice[]): { date: string; time: string } {
  const latest = dates.reduce((a, { startsAt }) => (startsAt > a ? startsAt : a), '')
  const after = latest ? new Date(latest) : defaultStart()
  return toInputs(latest ? new Date(after.getFullYear(), after.getMonth(), after.getDate() + 1, 19) : after)
}
