import {
  type MyResponse as Response,
  type NightDetail as Night,
  type Reply,
  type SaveResponseBody,
} from '@gameseater/core'
import { useEffect, useState } from 'react'
import { ApiError } from '../api.ts'
import { ActionSheet } from '../dialogs.tsx'
import { Cross, GraduationCap, Help, Lock } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import ScreenHeader from '../ScreenHeader.tsx'
import { primaryButton, sheetAction, toast } from '../ui.ts'
import { AttendanceControl, ReplyChip } from './Attendance.tsx'
import type { NightsApi } from './Nights.tsx'
import Ranking, { type RankedGame } from './Ranking.tsx'
import { findingDate, mayRank, nightWhen } from './nightText.ts'

type Props = {
  player: StoredPlayer
  nightId: string
  api: Pick<NightsApi, 'getNight' | 'getMyResponse' | 'saveMyResponse'>
  /** The game "Rank it instead" led here from. */
  foundId?: string | undefined
  /** Back to the night, with it as it now stands if this screen has learnt so. */
  onClose: (night?: Night) => void
}

/** The response as it is being changed: nothing is saved until Save. */
type Draft = { attendance: Reply | null; ranking: RankedGame[] }

const CHOOSE = 'Choose Yes, Maybe or No to save.'

const onNight = (night: Night) => (ranked: { gameId: string }) =>
  night.suggestions.some(({ id }) => id === ranked.gameId)

/** What the server has, leaving out a game withdrawn between its two answers. */
const draftOf = ({ attendance, ranking }: Response, night: Night): Draft => ({
  attendance,
  ranking: ranking.filter(onNight(night)).map(({ gameId, canTeach }) => ({ gameId, canTeach })),
})

/** While the night finds a date there is no attendance to send, only the ranking (FR-DP-3). */
const bodyOf = (attendance: Reply | null, ranking: RankedGame[]): SaveResponseBody => ({
  ...(attendance ? { attendance } : {}),
  ranking: ranking.map(({ gameId, canTeach }, i) => ({ gameId, rank: i + 1, canTeach })),
})

/** S9, My response: whether the player is coming, their ranking and what they can teach (FR-RP-1 to 5). */
export default function MyResponse({ player, nightId, api, foundId, onClose }: Props) {
  const { id, secret } = player
  const [night, setNight] = useState<Night | null>(null)
  const [saved, setSaved] = useState<Draft>({ attendance: null, ranking: [] })
  const [draft, setDraft] = useState(saved)
  const [found, setFound] = useState(foundId)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  /** What the last save said: that it failed, or what changed on the night meanwhile. */
  const [problem, setProblem] = useState<{ text: string; retry: boolean } | null>(null)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    let current = true
    const credentials = { id, secret }
    Promise.all([api.getNight(credentials, nightId), api.getMyResponse(credentials, nightId)]).then(
      ([loaded, mine]) => {
        if (!current) return
        setNight(loaded)
        setSaved(draftOf(mine, loaded))
        setDraft(draftOf(mine, loaded))
      },
      () => current && setLoadFailed(true),
    )
    return () => {
      current = false
    }
  }, [api, id, secret, nightId])

  const changed = JSON.stringify(draft) !== JSON.stringify(saved)
  useEffect(() => {
    if (!changed) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [changed])

  if (!night) {
    return (
      <div data-full-screen className="flex h-full flex-col">
        <ScreenHeader title="My response" onBack={() => onClose()} />
        {loadFailed && (
          <div role="status" className={`${toast} m-4`}>
            Couldn&apos;t load your response. Check your connection.
          </div>
        )}
      </div>
    )
  }

  const { attendance, ranking } = draft
  const finding = findingDate(night)
  /** The player may rank: while finding a date, a Yes or Maybe to a date; otherwise a Yes or Maybe to the night. */
  const ranks = finding ? mayRank(night) : attendance === 'yes' || attendance === 'maybe'

  /** The night moved on, and nothing was saved: shows it as it now stands, and what that means here. */
  async function catchUp(before: Night, code: string | undefined) {
    const now = await api.getNight({ id, secret }, nightId)
    if (now.status === 'cancelled') return onClose(now)
    setNight(now)
    setSaved({ ...saved, ranking: saved.ranking.filter(onNight(now)) })
    if (!now.canRespond) {
      return setProblem({ text: "Your changes weren't saved.", retry: false })
    }
    const gone = ranking.filter(ranked => !onNight(now)(ranked))
    if (code !== 'game-gone' || gone.length === 0) throw new Error('nothing to show for the refusal')
    const names = gone.map(({ gameId }) => before.suggestions.find(game => game.id === gameId)!.name)
    setDraft({ ...draft, ranking: ranking.filter(onNight(now)) })
    setProblem({
      text:
        names.length === 1
          ? `${names[0]} was withdrawn, so it's no longer in your ranking. Check it and save again.`
          : `${names.join(', ')} were withdrawn, so they're no longer in your ranking. Check it and save again.`,
      retry: false,
    })
  }

  async function save(shown: Night) {
    if ((!finding && !attendance) || saving) return
    setLeaving(false)
    setSaving(true)
    setProblem(null)
    try {
      return onClose(await api.saveMyResponse({ id, secret }, nightId, bodyOf(finding ? null : attendance, ranking)))
    } catch (error) {
      try {
        if (!(error instanceof ApiError) || error.status !== 409) throw error
        await catchUp(shown, error.code)
      } catch {
        setProblem({ text: "Couldn't save. Your changes are still here.", retry: true })
      }
    }
    setSaving(false)
  }

  const subtitle = (
    <p className="shrink-0 truncate px-4 pt-3 text-callout text-ink-muted">
      {`${night.groupName} · ${nightWhen(night).date}`}
    </p>
  )
  const notice = problem && (
    <div role="status" className={`${toast} mx-4 mb-4 shrink-0 justify-between gap-3`}>
      <span className="min-w-0 wrap-anywhere">{problem.text}</span>
      {problem.retry && (
        <button
          type="button"
          className="flex min-h-touch-min flex-none items-center font-semibold underline focus-visible:outline-2 focus-visible:outline-bg"
          onClick={() => save(night)}
        >
          Try again
        </button>
      )}
    </div>
  )

  if (!night.canRespond) {
    return (
      <div data-full-screen className="flex h-full flex-col">
        <ScreenHeader title="My response" onBack={() => onClose(night)} />
        {subtitle}
        <Closed night={night} draft={saved} />
        {notice}
      </div>
    )
  }

  return (
    <div data-full-screen className="flex h-full flex-col">
      <ScreenHeader title="My response" onBack={() => (changed ? setLeaving(true) : onClose(night))} />
      {subtitle}
      {/* Still while it saves: a change made then would be lost when the save lands. */}
      <div inert={saving} className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-col gap-3 px-4 pt-4 pb-3">
          {!finding && (
            <AttendanceControl value={attendance} onSelect={reply => setDraft({ ...draft, attendance: reply })} />
          )}
          {!finding && attendance === 'maybe' && (
            <p role="status" className="flex items-start gap-2 rounded-md bg-maybe-tint p-3 text-callout">
              <span className="flex-none pt-0.5 text-maybe">
                <Help size={16} />
              </span>
              As a Maybe, you&apos;re seated after everyone who said Yes.
            </p>
          )}
        </div>
        {finding && !ranks ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-ink-muted">
            <Help size={40} />
            <p className="text-body">Answer Yes or Maybe to a date to rank games.</p>
          </div>
        ) : !finding && attendance === null ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-ink-muted">
            <Help size={40} />
            <p className="text-body">Choose Yes or Maybe to rank games.</p>
          </div>
        ) : !finding && attendance === 'no' ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-ink-muted">
            <Cross size={40} />
            <p className="text-body">You&apos;re not coming. You can change this until responses are locked.</p>
          </div>
        ) : (
          <Ranking
            games={night.suggestions}
            ranking={ranking}
            foundId={found}
            onChange={next => {
              setFound(undefined)
              setDraft({ ...draft, ranking: next })
            }}
          />
        )}
      </div>
      {notice}
      <div className="border-t border-separator bg-surface px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+--spacing(2))]">
        {!finding && !attendance && <p className="pb-2 text-center text-footnote text-ink-muted">{CHOOSE}</p>}
        <button
          type="button"
          className={primaryButton}
          disabled={(finding ? !ranks : !attendance) || saving}
          onClick={() => save(night)}
        >
          Save
        </button>
      </div>
      {leaving && (
        <ActionSheet title="Save your changes?" onCancel={() => setLeaving(false)}>
          <button type="button" className={sheetAction('accent')} onClick={() => save(night)}>
            Save
          </button>
          <button type="button" className={sheetAction('warning')} onClick={() => onClose(night)}>
            Discard
          </button>
        </ActionSheet>
      )}
    </div>
  )
}

const CLOSED_REPLY: Record<Reply, string> = {
  yes: "You're coming",
  maybe: 'You might be coming',
  no: "You're not coming",
}

/** The response once it can no longer change: the organiser locked the night, or it is over (FR-RP-5). */
function Closed({ night, draft: { attendance, ranking } }: { night: Night; draft: Draft }) {
  return (
    <>
      <div className="flex shrink-0 flex-col gap-3 px-4 pt-4 pb-3">
        <p className="flex items-center gap-2 text-headline">
          {attendance && <ReplyChip reply={attendance} />}
          <span>{attendance ? CLOSED_REPLY[attendance] : "You didn't reply"}</span>
        </p>
        <p role="status" className="flex items-center gap-2 text-callout">
          <span className="flex-none text-ink-muted">
            <Lock />
          </span>
          {night.status === 'locked'
            ? 'Responses are locked. Ask the organiser to unlock.'
            : 'This night is over. Responses are closed.'}
        </p>
      </div>
      {attendance !== 'no' && ranking.length > 0 && (
        <div className="mx-4 mb-[calc(env(safe-area-inset-bottom)+--spacing(4))] min-h-0 overflow-y-auto overscroll-contain rounded-md">
          <h2 className="px-4 pt-4 pb-2 text-footnote tracking-[0.02em] text-ink-muted uppercase">Your ranking</h2>
          <ol aria-label="Your ranking" className="overflow-hidden rounded-b-md bg-surface">
            {ranking.map(({ gameId, canTeach }, i) => (
              <li
                key={gameId}
                className="flex min-h-row-height items-center gap-3 border-b border-separator py-2 pr-4 pl-3 last:border-b-0"
              >
                <span className="flex size-7 flex-none items-center justify-center rounded-full bg-accent text-callout font-bold text-on-accent">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 text-body wrap-anywhere">
                  {night.suggestions.find(game => game.id === gameId)?.name}
                </span>
                {canTeach && (
                  <span className="flex flex-none items-center gap-1 text-footnote text-ink-muted">
                    <GraduationCap />
                    Teaching
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  )
}
