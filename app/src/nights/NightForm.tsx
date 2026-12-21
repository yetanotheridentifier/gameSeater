import {
  API_LIMITS,
  locationSchema,
  nightTime,
  type CreateNightBody,
  type GroupSummary,
  type NightDetail,
} from '@gameseater/core'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { FormSheet } from '../dialogs.tsx'
import { Calendar, Clock, Pin, Users, Warning } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import { textField, toast } from '../ui.ts'
import type { NightsApi } from './Nights.tsx'

/** How long typing pauses before the past locations are asked for, in milliseconds. */
const TYPING_PAUSE = 200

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

/** S7, New night and Edit night: group, date and start as rows with the phone's own pickers, and the place. */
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
  const { id: playerId, secret } = player
  // The time a start is judged against, read again each time the date or start changes.
  const [now, setNow] = useState(() => Date.now())
  const [id]= useState(() => night?.id ?? crypto.randomUUID())
  const [groupId, setGroupId] = useState(night?.groupId ?? groups?.[0]?.id ?? '')
  const [initial] = useState(() => toInputs(night ? new Date(night.startsAt) : defaultStart()))
  const [date, setDate] = useState(initial.date)
  const [time, setTime] = useState(initial.time)
  const [location, setLocation] = useState(night?.location ?? '')
  // What to look past locations up by: only ever what was typed, not what was picked or already there.
  const [typed, setTyped] = useState('')
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const locationId = useId()
  const hintId = useId()

  useEffect(() => {
    if (!typed.trim()) return
    let current = true
    const timer = setTimeout(() => {
      // Suggestions are a convenience: when they cannot be had, the field works without them.
      api.listLocations({ id: playerId, secret }, groupId, typed.trim()).then(
        found => current && setSuggestions(found.filter(place => place !== typed.trim())),
        () => {},
      )
    }, TYPING_PAUSE)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [api, playerId, secret, typed, groupId])

  const unmoved = date === initial.date && time === initial.time
  const start = night && unmoved ? new Date(night.startsAt) : new Date(`${date}T${time}`)
  const valid = !Number.isNaN(start.getTime())
  const startsAt = valid ? start.toISOString() : ''
  // A night that has started can keep its start, so its place can still be corrected.
  const passed = valid && start.getTime() <= now && !(night && unmoved)
  const parsedLocation = locationSchema.safeParse(location)
  const changed = !night || !unmoved || (parsedLocation.success && parsedLocation.data !== night.location)
  const canSubmit = valid && !passed && parsedLocation.success && changed && !!groupId && !saving
  const shown = valid ? nightTime(startsAt) : null

  function type(value: string) {
    setLocation(value)
    setTyped(value)
    if (!value.trim()) setSuggestions([])
  }

  async function submit() {
    if (!parsedLocation.success) return
    setSaving(true)
    setFailed(false)
    try {
      await onSubmit(groupId, {
        id,
        startsAt,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        location: parsedLocation.data,
      })
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }

  return (
    <FormSheet title={title} action={action} canSubmit={canSubmit} onCancel={onCancel} onSubmit={submit}>
      <div className="flex min-h-0 flex-1 flex-col gap-6 px-4 pt-6 pb-[calc(env(safe-area-inset-bottom)+--spacing(2))]">
        <div className="shrink-0 overflow-hidden rounded-md bg-surface">
          {groups && (
            <PickerRow
              icon={<Users size={20} />}
              label="Group"
              value={groups.find(group => group.id === groupId)?.name ?? ''}
            >
              <select
                aria-label="Group"
                value={groupId}
                className={picker}
                onChange={event => {
                  setGroupId(event.target.value)
                  setSuggestions([])
                }}
              >
                {groups.map(group => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
            </PickerRow>
          )}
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
          <PickerRow icon={<Clock size={20} />} label="Start" value={shown?.time ?? ''}>
            <input
              type="time"
              aria-label="Start"
              required
              value={time}
              className={picker}
              onClick={openPicker}
              onChange={event => {
                setTime(event.target.value)
                setNow(Date.now())
              }}
            />
          </PickerRow>
        </div>
        {passed && (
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
            onChange={event => type(event.target.value)}
            className={`${textField} shrink-0 border-control-border`}
          />
          {suggestions.length > 0 && (
            <ul
              aria-label="Previous locations"
              className="min-h-0 overflow-y-auto overscroll-contain rounded-md border border-separator bg-surface"
            >
              {suggestions.map(place => (
                <li key={place} className="border-b border-separator last:border-b-0">
                  <button
                    type="button"
                    className="flex min-h-touch-min w-full items-center gap-3 px-4 py-2 text-left text-body text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                    onClick={() => {
                      setLocation(place)
                      setTyped('')
                      setSuggestions([])
                    }}
                  >
                    <span className="flex-none text-ink-muted">
                      <Pin />
                    </span>
                    <span className="min-w-0 truncate">{place}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p id={hintId} className="text-footnote text-ink-muted">
            Don&apos;t enter a home address.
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
