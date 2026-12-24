import {
  API_LIMITS,
  locationSchema,
  nightTime,
  type DateOptionView,
  type NightDetail as Night,
  type Reply,
} from '@gameseater/core'
import { useId, useState, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { ActionSheet, FormSheet } from '../dialogs.tsx'
import { Check, Cross, Help, Star } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import ScreenHeader from '../ScreenHeader.tsx'
import { primaryButton, sheetAction, textField, toast } from '../ui.ts'
import { AttendanceControl } from './Attendance.tsx'
import type { NightsApi } from './Nights.tsx'
import { optionLabel, optionText, tallyText } from './nightText.ts'

/** The own-answer icon of a date: the same Yes, Maybe and No marks as attendance, small. */
const MARKS: Record<Reply, { label: string; icon: ReactNode; look: string }> = {
  yes: { label: 'Yes', icon: <Check size={14} />, look: 'bg-accent text-on-accent' },
  maybe: { label: 'Maybe', icon: <Help size={14} />, look: 'border border-maybe bg-maybe-tint text-maybe' },
  no: { label: 'No', icon: <Cross size={14} />, look: 'border border-control-border text-ink-muted' },
}

/** "Enough": the date has the players for the games its Yes members suggested (FR-DP-4). */
function EnoughMark() {
  return (
    <span className="inline-flex flex-none items-center gap-1 rounded-sm bg-highlight px-2 py-0.5 text-footnote font-semibold text-ink">
      <Check size={14} />
      Enough
    </span>
  )
}

/**
 * A real checkbox drawn as the Can teach box (FR-RP-4), with its label beside it and a 48 px hit area: I can
 * host on a date (FR-DP-10), and the poll's own I can host setting.
 */
export function CheckRow({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  hint?: string
}) {
  const labelId = useId()
  const hintId = useId()
  return (
    <label className="relative flex min-h-touch-min cursor-pointer items-center gap-3">
      <input
        type="checkbox"
        checked={checked}
        aria-labelledby={labelId}
        aria-describedby={hint ? hintId : undefined}
        onChange={event => onChange(event.target.checked)}
        className="peer absolute inset-0 size-full cursor-pointer opacity-0"
      />
      <span
        aria-hidden="true"
        className={`flex size-6 flex-none items-center justify-center rounded-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus ${checked ? 'bg-accent text-on-accent' : 'border-2 border-control-border bg-surface'}`}
      >
        {checked && <Check size={16} strokeWidth={3} />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span id={labelId} className="text-body">
          {label}
        </span>
        {hint && (
          <span id={hintId} className="text-footnote text-ink-muted">
            {hint}
          </span>
        )}
      </span>
    </label>
  )
}

/**
 * The dates of a night finding a date (S6, FR-DP-4): counts without names, the Enough mark and the player's
 * own answer as a small icon, with a star for Best for me. Whoever picks gets Pick on each date still to come,
 * and, while the poll takes I can host, the names of who can host each date (FR-DP-10).
 */
export function DateOptionList({
  night,
  onPick,
}: {
  night: Night
  /** Given to the organiser and group admins, who pick the date. */
  onPick?: (option: DateOptionView) => void
}) {
  // Read once, so a date that starts while the screen is open still shows Pick until it is left and opened again.
  const [now] = useState(() => new Date().toISOString())
  return (
    <section aria-label="Dates" className="shrink-0">
      <h3 className="px-4 pb-2 text-footnote tracking-[0.02em] text-ink-muted uppercase">{`Dates · ${night.dateOptions.length}`}</h3>
      <ul aria-label="Dates" className="overflow-hidden rounded-md bg-surface">
        {night.dateOptions.map(option => (
          <li key={option.id} className="flex min-h-16 items-center gap-3 border-b border-separator px-4 py-2 last:border-b-0">
            {option.myAnswer ? (
              <span
                role="img"
                aria-label={`You: ${MARKS[option.myAnswer].label}`}
                className={`flex size-6 flex-none items-center justify-center rounded-full ${MARKS[option.myAnswer].look}`}
              >
                {MARKS[option.myAnswer].icon}
              </span>
            ) : (
              <span aria-hidden="true" className="size-6 flex-none" />
            )}
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-body whitespace-nowrap">
                {optionText(option.startsAt, night.timeZone)}
                {option.myBest && (
                  <span role="img" aria-label="Best for me" className="text-accent">
                    <Star filled />
                  </span>
                )}
              </span>
              <span className="block text-footnote text-ink-muted">{tallyText(option)}</span>
              {option.hostNames && option.hostNames.length > 0 && (
                <span className="block text-footnote text-ink-muted">{`Can host: ${option.hostNames.join(', ')}`}</span>
              )}
            </span>
            {option.enough && <EnoughMark />}
            {onPick && option.startsAt > now && (
              <button
                type="button"
                aria-label={`Pick ${optionLabel(option.startsAt, night.timeZone)}`}
                className="flex min-h-touch-min flex-none items-center text-callout font-semibold text-accent focus-visible:outline-2 focus-visible:outline-focus"
                onClick={() => onPick(option)}
              >
                Pick
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The player's answers as Your dates holds them: per date, Best for me, and the dates they can host. */
type Answers = { answers: Map<string, Reply>; best: string | null; hosts: Set<string> }

const answersOf = (night: Night): Answers => ({
  answers: new Map(night.dateOptions.flatMap(({ id, myAnswer }) => (myAnswer ? [[id, myAnswer] as const] : []))),
  best: night.dateOptions.find(({ myBest }) => myBest)?.id ?? null,
  hosts: new Set(night.dateOptions.filter(({ myHost }) => myHost).map(({ id }) => id)),
})

const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(id => b.has(id))

/**
 * S18, Your dates: Yes, Maybe or No for each date, and one of the Yes or Maybe ones as Best for me
 * (FR-DP-2). While the poll takes I can host, each Yes or Maybe also has an I can host tick, which a No
 * clears (FR-DP-10). Nothing is saved until Save, which sends every answer at once.
 */
export function YourDates({
  night,
  player,
  api,
  onClose,
}: {
  night: Night
  player: StoredPlayer
  api: Pick<NightsApi, 'saveDateAnswers'>
  /** Back to the night, with it as it now stands if this screen has learnt so. */
  onClose: (night?: Night) => void
}) {
  const [saved] = useState(() => answersOf(night))
  const [draft, setDraft] = useState(saved)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [leaving, setLeaving] = useState(false)

  const best = draft.best !== null && draft.answers.get(draft.best) !== 'no' && draft.answers.has(draft.best) ? draft.best : null
  const hosting = night.hosting === true
  const changed =
    best !== saved.best ||
    draft.answers.size !== saved.answers.size ||
    [...draft.answers].some(([id, answer]) => saved.answers.get(id) !== answer) ||
    (hosting && !sameSet(draft.hosts, saved.hosts))

  async function save() {
    if (saving || !changed) return
    setLeaving(false)
    setSaving(true)
    setFailed(false)
    try {
      const answers = night.dateOptions.flatMap(({ id }) => {
        const answer = draft.answers.get(id)
        if (!answer) return []
        return hosting ? [{ optionId: id, answer, canHost: draft.hosts.has(id) }] : [{ optionId: id, answer }]
      })
      onClose(await api.saveDateAnswers({ id: player.id, secret: player.secret }, night.id, { answers, best }))
    } catch (error) {
      // A refusal means the night moved on, so there is nothing here to keep trying.
      if (error instanceof ApiError && error.status === 409) return onClose()
      setFailed(true)
      setSaving(false)
    }
  }

  return (
    <div data-full-screen className="flex h-full flex-col">
      <ScreenHeader title="Your dates" onBack={() => (changed ? setLeaving(true) : onClose())} />
      <p className="shrink-0 truncate px-4 pt-3 text-callout text-ink-muted">{`${night.groupName} · Find a date`}</p>
      <div inert={saving} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-4">
        {night.dateOptions.map(({ id, startsAt }) => {
          const answer = draft.answers.get(id) ?? null
          return (
            <div key={id} role="group" aria-label={optionLabel(startsAt, night.timeZone)} className="flex flex-col gap-1 rounded-md bg-surface py-1 pr-3 pl-4 pb-3">
              <div className="flex min-h-touch-min items-center gap-2">
                <span className="flex-1 text-headline">{optionText(startsAt, night.timeZone)}</span>
                {answer && answer !== 'no' && (
                  <button
                    type="button"
                    aria-pressed={best === id}
                    onClick={() => setDraft({ ...draft, best: best === id ? null : id })}
                    className={`inline-flex min-h-touch-min items-center focus-visible:outline-2 focus-visible:outline-focus`}
                  >
                    <span
                      className={`inline-flex items-center gap-1 rounded-sm px-2.5 py-1 text-callout font-semibold ${best === id ? 'border-2 border-accent bg-highlight text-ink' : 'border border-control-border bg-surface text-ink-muted'}`}
                    >
                      <span className={best === id ? 'text-accent' : ''}>
                        <Star filled={best === id} />
                      </span>
                      Best for me
                    </span>
                  </button>
                )}
              </div>
              <AttendanceControl
                label="Your answer"
                value={answer}
                onSelect={reply => {
                  const hosts = new Set(draft.hosts)
                  if (reply === 'no') hosts.delete(id)
                  setDraft({ ...draft, answers: new Map(draft.answers).set(id, reply), hosts })
                }}
              />
              {hosting && answer && answer !== 'no' && (
                <CheckRow
                  label="I can host"
                  checked={draft.hosts.has(id)}
                  onChange={checked => {
                    const hosts = new Set(draft.hosts)
                    if (checked) hosts.add(id)
                    else hosts.delete(id)
                    setDraft({ ...draft, hosts })
                  }}
                />
              )}
            </div>
          )
        })}
      </div>
      {failed && (
        <div role="status" className={`${toast} mx-4 mb-4 shrink-0`}>
          Couldn&apos;t save. Your changes are still here.
        </div>
      )}
      <div className="border-t border-separator bg-surface px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+--spacing(2))]">
        <button type="button" className={primaryButton} disabled={!changed || saving} onClick={save}>
          Save
        </button>
      </div>
      {leaving && (
        <ActionSheet title="Save your changes?" onCancel={() => setLeaving(false)}>
          <button type="button" className={sheetAction('accent')} onClick={save}>
            Save
          </button>
          <button type="button" className={sheetAction('warning')} onClick={() => onClose()}>
            Discard
          </button>
        </ActionSheet>
      )}
    </div>
  )
}

/** A host's place as the location hint writes one (FR-GN-2): "Jim's". */
const hostPlace = (name: string) => `${name}'s`

/**
 * S19, Pick this date: the date and its replies to confirm, and the location, which the night must have
 * (FR-DP-6). Who can host the date is listed, and choosing one fills the location with their place, which
 * can still be edited (FR-DP-10). Picking cannot be undone, so the sheet says what happens to the answers.
 */
export function PickDate({
  night,
  option,
  player,
  api,
  onClose,
  onPicked,
}: {
  night: Night
  option: DateOptionView
  player: StoredPlayer
  api: Pick<NightsApi, 'pickDate' | 'getNight'>
  onClose: () => void
  /** The night as it now is: open, at the picked date. */
  onPicked: (night: Night) => void
}) {
  const [location, setLocation] = useState(night.location ?? '')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const locationId = useId()
  const hintId = useId()
  const hostsId = useId()
  const parsed = locationSchema.safeParse(location)
  const { date, time } = nightTime(option.startsAt, night.timeZone)
  const hosts = option.hostNames ?? []

  async function pick() {
    if (!parsed.success) return
    setSaving(true)
    setFailed(false)
    try {
      const body = parsed.data === night.location ? { optionId: option.id } : { optionId: option.id, location: parsed.data }
      onPicked(await api.pickDate({ id: player.id, secret: player.secret }, night.id, body))
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // Someone else picked, or the date went: shows the night as it is now.
        const now = await api.getNight({ id: player.id, secret: player.secret }, night.id).catch(() => null)
        if (now) return onPicked(now)
      }
      setFailed(true)
      setSaving(false)
    }
  }

  return (
    <FormSheet title="Pick this date" action="Pick" canSubmit={parsed.success && !saving} onCancel={onClose} onSubmit={pick}>
      <div className="flex min-h-0 flex-1 flex-col gap-6 px-4 pt-6 pb-[calc(env(safe-area-inset-bottom)+--spacing(2))]">
        <dl className="shrink-0 overflow-hidden rounded-md bg-surface">
          {(
            [
              ['Date', date],
              ['Start', time],
              ['Replies', `${option.yes} yes · ${option.maybe} maybe`],
            ] as const
          ).map(([name, value]) => (
            <div key={name} className="flex min-h-13 items-center gap-3 border-b border-separator px-4 py-2 last:border-b-0">
              <dt className="flex-1 text-body">{name}</dt>
              <dd className={`text-body ${name === 'Replies' ? 'text-ink-muted' : ''}`}>{value}</dd>
            </div>
          ))}
        </dl>
        {hosts.length > 0 && (
          <div className="flex shrink-0 flex-col gap-2">
            <h3 id={hostsId} className="text-callout font-semibold">
              Can host
            </h3>
            <div role="radiogroup" aria-labelledby={hostsId} className="flex flex-wrap gap-2">
              {hosts.map(name => {
                const chosen = location === hostPlace(name)
                return (
                  <button
                    key={name}
                    type="button"
                    role="radio"
                    aria-checked={chosen}
                    onClick={() => setLocation(hostPlace(name))}
                    className="inline-flex min-h-touch-min items-center focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <span
                      className={`inline-flex items-center rounded-sm px-2.5 py-1 text-callout font-semibold ${chosen ? 'border-2 border-accent bg-highlight text-ink' : 'border border-control-border bg-surface text-ink-muted'}`}
                    >
                      {name}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
        <div className="flex shrink-0 flex-col gap-2">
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
            onChange={event => setLocation(event.target.value)}
            className={`${textField} border-control-border`}
          />
          <p id={hintId} className="text-footnote text-ink-muted">
            {night.location === null ? "Needed to pick the date. Don't enter a home address." : "Don't enter a home address."}
          </p>
        </div>
        <p className="px-4 text-callout text-ink-muted">
          Everyone&apos;s answer for this date becomes their reply. The other dates and their answers are removed.
        </p>
        {failed && (
          <div role="status" className={toast}>
            Couldn&apos;t save. Your changes are still here.
          </div>
        )}
      </div>
    </FormSheet>
  )
}
