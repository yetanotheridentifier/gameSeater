import {
  arrangeSeats,
  assessPlan,
  blocksPublishing,
  movePlayer,
  planInput,
  planTablesOf,
  playerRange,
  samePlan,
  unseatedPlayers,
  type NightDetail as Night,
  type NightResponses,
  type OptimiserInput,
  type Planning,
  type PlanTable,
  type SavePlanBody,
  type Warning as PlanWarning,
} from '@gameseater/core'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, type Credentials } from '../api.ts'
import { ActionSheet } from '../dialogs.tsx'
import { Check, Lock, Rotate, Warning } from '../icons.tsx'
import type { NightsApi } from '../nights/Nights.tsx'
import type { StoredPlayer } from '../player.ts'
import ScreenHeader, { headerButton } from '../ScreenHeader.tsx'
import { blockedButton, primaryButton, sheetAction, textButton, toast } from '../ui.ts'
import MovePlayer from './MovePlayer.tsx'
import SharePlan from './SharePlan.tsx'
import { countsText, moveOptions, ordinal, rankOf, scoreLine, tableWarning } from './planText.ts'
import { solveInWorker, type SolveReply } from './solveClient.ts'
import TableCard, { MaybeChip, seatItem, SeatName, seatRow, Teaching } from './TableCard.tsx'
import { nightWhen } from '../nights/nightText.ts'

type Props = {
  player: StoredPlayer
  nightId: string
  api: Pick<NightsApi, 'getNight' | 'getResponses' | 'getPlanning' | 'getPlan' | 'lockNight' | 'savePlan'>
  /** The optimiser, in its Web Worker; a stand-in in tests. */
  solve?: (input: OptimiserInput) => Promise<SolveReply>
  /** Back to the night, with it as this screen last saw it. */
  onClose: (night?: Night) => void
}

type View = {
  night: Night
  responses: NightResponses
  notReplied: string[]
  /** The plan on the screen, null until one is made; and the one members see. */
  tables: PlanTable[] | null
  published: PlanTable[] | null
}

const GONE = 'Someone in this plan is no longer coming, so they have no seat.'

/** The night, its replies and its plan, as the server has them. */
async function fetchView(api: Props['api'], credentials: Credentials, nightId: string): Promise<View> {
  const [night, responses, { notReplied, plan }] = await Promise.all([
    api.getNight(credentials, nightId),
    api.getResponses(credentials, nightId),
    api.getPlanning(credentials, nightId),
  ])
  return { night, responses, notReplied, tables: plan?.tables ?? null, published: plan?.published ?? null }
}

/** A saved plan as the night now stands: without anyone who has left the group since, or any game that has gone. */
function stillStanding(tables: PlanTable[], night: Night, responses: NightResponses) {
  const kept = tables
    .filter(({ gameId }) => night.suggestions.some(({ id }) => id === gameId))
    .map(({ gameId, playerIds }) => ({
      gameId,
      playerIds: playerIds.filter(id => responses.some(({ playerId }) => playerId === id)),
    }))
    .filter(({ playerIds }) => playerIds.length > 0)
  return { tables: kept, dropped: !samePlan(kept, tables) }
}

/**
 * S10, planning, for the organiser and group admins: lock responses, let the optimiser seat everyone, move
 * players by hand with the score and warnings kept up to date, and publish to the group (FR-TP-1 to 4).
 * Every change is saved as a draft at once. Members see only what was last published.
 */
export default function PlanTables({ player, nightId, api, solve = solveInWorker, onClose }: Props) {
  const { id, secret } = player
  const credentials = { id, secret }
  const [view, setView] = useState<View | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  /** What the screen is waiting for. It holds still meanwhile. */
  const [busy, setBusy] = useState<'planning' | 'publishing' | 'other' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  /** The last plan that could not be saved, to send again as it was. */
  const [unsaved, setUnsaved] = useState<SavePlanBody | null>(null)
  const [asking, setAsking] = useState<'unlock' | 'again' | 'leave' | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  const [sharing, setSharing] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const queue = useRef<{ running: boolean; next: SavePlanBody | null }>({ running: false, next: null })
  /** The player to put the focus back on once their sheet has gone. */
  const focusNext = useRef<string | null>(null)

  /** Shows a night just fetched, without anyone who has gone. True when it had to leave someone out. */
  function show(fresh: View): boolean {
    const standing = fresh.tables && stillStanding(fresh.tables, fresh.night, fresh.responses)
    setView({ ...fresh, tables: standing?.tables ?? null })
    return standing?.dropped ?? false
  }

  useEffect(() => {
    let current = true
    fetchView(api, { id, secret }, nightId).then(
      fresh => current && show(fresh) && setProblem(GONE),
      () => current && setLoadFailed(true),
    )
    return () => {
      current = false
    }
  }, [api, id, secret, nightId])

  useEffect(() => {
    if (focusNext.current === null) return
    document.querySelector<HTMLElement>(`[data-player="${focusNext.current}"]`)?.focus()
    focusNext.current = null
  })

  useEffect(() => {
    if (!unsaved) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [unsaved])

  /**
   * Saves a plan, one at a time: of those made while one is on its way only the newest is sent, so quick
   * moves cost few writes and never arrive out of order.
   */
  async function save(body: SavePlanBody) {
    queue.current.next = body
    if (queue.current.running) return
    queue.current.running = true
    while (queue.current.next) {
      const sending: SavePlanBody = queue.current.next
      queue.current.next = null
      try {
        saved(sending, await api.savePlan(credentials, nightId, sending))
      } catch (error) {
        // A newer plan is about to be sent in its place.
        if (!queue.current.next) await refused(sending, error)
      }
    }
    queue.current.running = false
  }
  const saveDraft = (tables: PlanTable[]) => void save({ id: crypto.randomUUID(), tables, publish: false })

  function saved({ publish }: SavePlanBody, { plan }: Planning) {
    setUnsaved(null)
    // Only what members see: the screen's own plan may already be newer than the one just saved.
    setView(shown => shown && { ...shown, published: plan?.published ?? null })
    if (publish) setBusy(null)
  }

  /** A save failed. A refusal means the night moved on, so shows it as it now stands. */
  async function refused(body: SavePlanBody, error: unknown) {
    if (error instanceof ApiError && error.status === 409) {
      setBusy('other')
      try {
        await catchUp(error.code === 'plan-outdated' ? body.tables : null)
        return setBusy(null)
      } catch {
        // Falls through: the plan on the screen is still the only copy.
      }
    }
    setBusy(null)
    setUnsaved({ ...body, publish: false })
    if (body.publish) setProblem("Couldn't publish. Try again.")
  }

  /** Shows the night as it now is, keeping `mine`, a plan the server says seats someone who has gone. */
  async function catchUp(mine: PlanTable[] | null) {
    const fresh = await fetchView(api, credentials, nightId)
    if (!fresh.night.canPlan) return onClose(fresh.night)
    setUnsaved(null)
    const standing = mine && fresh.night.status === 'locked' && stillStanding(mine, fresh.night, fresh.responses)
    if (standing && standing.dropped) {
      setView({ ...fresh, tables: standing.tables })
      setProblem(GONE)
      saveDraft(standing.tables)
    } else {
      show(fresh)
      setProblem("This night has changed, so your last change wasn't saved.")
    }
  }

  if (!view) {
    return (
      <div data-full-screen className="flex h-full flex-col">
        <ScreenHeader title="Plan tables" onBack={() => onClose()} />
        {loadFailed && (
          <div role="status" className={`${toast} m-4`}>
            Couldn&apos;t load the plan. Check your connection.
          </div>
        )}
      </div>
    )
  }

  if (sharing) return <SharePlan player={player} night={view.night} api={api} onBack={() => setSharing(false)} />

  const { night, responses, notReplied, tables, published } = view
  const input = planInput(responses, night.suggestions)
  const locked = night.status === 'locked'

  /** Seats everyone who has replied, read again now that nobody can change their reply. */
  async function plan(now: Night) {
    setBusy('planning')
    setProblem(null)
    try {
      const replies = await api.getResponses(credentials, nightId)
      const { result } = await solve(planInput(replies, now.suggestions))
      const planned = planTablesOf(result)
      setView(shown => shown && { ...shown, night: now, responses: replies, tables: planned })
      saveDraft(planned)
    } catch {
      setProblem("Couldn't make a plan. Check your connection and try again.")
    }
    setBusy(null)
  }

  /** Locks or unlocks. Null when it could not, having said so. */
  async function setLocked(lock: boolean): Promise<Night | null> {
    setBusy('other')
    setProblem(null)
    try {
      const now = await api.lockNight(credentials, nightId, lock)
      setView(shown => shown && { ...shown, night: now, ...(lock ? {} : { tables: null, published: null }) })
      return now
    } catch (error) {
      // On a refusal the night has been cancelled, or is over, since this screen opened.
      if (error instanceof ApiError && error.status === 409) onClose()
      else setProblem(lock ? "Couldn't lock responses. Try again." : "Couldn't unlock responses. Try again.")
      return null
    } finally {
      setBusy(null)
    }
  }

  async function lockAndPlan() {
    const now = locked ? night : await setLocked(true)
    if (now) await plan(now)
  }

  function unlock() {
    setAsking(null)
    queue.current.next = null
    setUnsaved(null)
    void setLocked(false)
  }

  const back = () => (unsaved ? setAsking('leave') : onClose(night))
  const notice = (problem || unsaved) && (
    <div role="status" className={`${toast} mx-4 mb-3 shrink-0 justify-between gap-3`}>
      <span className="min-w-0 wrap-anywhere">{problem ?? "Couldn't save. Your changes are still here."}</span>
      {!problem && unsaved && (
        <button
          type="button"
          className="flex min-h-touch-min flex-none items-center font-semibold underline focus-visible:outline-2 focus-visible:outline-bg"
          onClick={() => save(unsaved)}
        >
          Try again
        </button>
      )}
    </div>
  )
  const lockRow = (
    <div className="flex min-h-touch-min shrink-0 items-center gap-2 px-4 pt-3 text-callout">
      <span className="flex-none text-ink-muted">
        <Lock />
      </span>
      <span className="flex-1">Responses locked</span>
      <Unlock onClick={() => (tables ? setAsking('unlock') : unlock())} />
    </div>
  )

  if (!tables) {
    const named = (attendance: 'yes' | 'maybe') =>
      responses.filter(response => response.attendance === attendance).map(({ displayName }) => displayName)
    const lists = [
      ['Coming', named('yes')],
      ['Maybe', named('maybe')],
      ['Not replied', notReplied],
    ] as const
    const reason =
      night.suggestions.length === 0
        ? 'No games have been suggested yet.'
        : named('yes').length === 0
          ? 'Nobody has said Yes yet.'
          : null
    return (
      <div data-full-screen inert={busy !== null} className="flex h-full flex-col">
        <ScreenHeader title="Plan tables" onBack={back} />
        {locked && lockRow}
        <p className="shrink-0 truncate px-4 py-3 text-callout text-ink-muted">
          {`${night.groupName} · ${nightWhen(night).date}`}
        </p>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3">
          <ul className="overflow-hidden rounded-md bg-surface">
            {lists.map(([label, names]) => (
              <li key={label} className="border-b border-separator px-4 py-2 last:border-b-0">
                <span className="flex justify-between gap-2 text-body">
                  {label}
                  <b className="font-semibold">{names.length}</b>
                </span>
                {names.length > 0 && (
                  <span className="block text-footnote wrap-anywhere text-ink-muted">{names.join(', ')}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
        {notice}
        <Footer text={reason ?? (locked ? undefined : 'Locking stops changes to responses. You can unlock later.')}>
          <button type="button" className={primaryButton} disabled={reason !== null || busy !== null} onClick={lockAndPlan}>
            {busy === 'planning' ? 'Planning…' : locked ? 'Plan the tables' : 'Lock and plan'}
          </button>
        </Footer>
      </div>
    )
  }

  const gameNamed = (gameId: string) => night.suggestions.find(game => game.id === gameId)!
  const { warnings } = assessPlan(input, tables)
  const outside = new Set(warnings.filter(blocksPublishing).map(warning => 'gameId' in warning && warning.gameId)).size
  const blocked = outside > 0 || tables.length === 0
  const untaught = warnings.flatMap(warning => (warning.type === 'no-teacher' ? [gameNamed(warning.gameId).name] : []))
  const shownToMembers = published !== null && samePlan(tables, published)
  const byId = (playerId: string) => responses.find(response => response.playerId === playerId)!
  const warningsAt = (gameId: string, among: PlanWarning[]) =>
    among.flatMap(warning =>
      (warning.type === 'off-count' || warning.type === 'no-teacher') && warning.gameId === gameId
        ? [tableWarning(warning)]
        : [],
    )
  const unseated = unseatedPlayers(input, tables).map(byId)
  /** Whether a game someone ranked is running with room for one more. */
  const hasRoom = ({ ranking }: NightResponses[number]) =>
    tables.some(
      ({ gameId, playerIds }) =>
        ranking.some(ranked => ranked.gameId === gameId) && playerIds.length < playerRange(gameNamed(gameId)).max,
    )

  function closeSheet() {
    focusNext.current = moving
    setMoving(null)
  }

  function moveTo(gameId: string | null) {
    const next = movePlayer(input, tables!, moving!, gameId)
    const { displayName } = byId(moving!)
    const where = gameId ? `is now at ${gameNamed(gameId).name}` : 'has no seat now'
    const wrong = gameId ? warningsAt(gameId, assessPlan(input, next).warnings) : []
    setAnnouncement([`${displayName} ${where}`, ...wrong].map(said => `${said}.`).join(' '))
    setProblem(null)
    setView(shown => shown && { ...shown, tables: next })
    saveDraft(next)
    closeSheet()
  }

  function publish(plan: PlanTable[]) {
    setBusy('publishing')
    setProblem(null)
    void save({ id: crypto.randomUUID(), tables: plan, publish: true })
  }

  return (
    <div data-full-screen className="flex h-full flex-col">
      {/* Still while it waits: a move made then would be lost when the answer lands. */}
      <div inert={busy !== null} className="flex min-h-0 flex-1 flex-col">
        <ScreenHeader
          title="Tables"
          onBack={back}
          action={
            <button type="button" aria-label="Plan again" className={headerButton} onClick={() => setAsking('again')}>
              <Rotate />
            </button>
          }
        />
        <p aria-live="polite" data-testid="announcement" className="sr-only">
          {announcement}
        </p>
        {shownToMembers ? (
          <div className="flex min-h-touch-min shrink-0 items-center gap-2 px-4 pt-3 text-callout">
            <span className="flex flex-none items-center gap-1 rounded-sm bg-accent px-2 py-0.5 text-footnote font-semibold text-on-accent">
              <Check size={14} />
              Published
            </span>
            <span className="min-w-0 flex-1 text-ink-muted">Members can see this plan</span>
            <Unlock onClick={() => setAsking('unlock')} />
          </div>
        ) : (
          lockRow
        )}
        {busy === 'planning' && (
          <p role="status" className="shrink-0 px-4 pt-3 text-callout text-ink-muted">
            Planning…
          </p>
        )}
        {!shownToMembers && <Banner outside={outside} empty={tables.length === 0} untaught={untaught} />}
        <p className="shrink-0 px-4 py-3 text-callout">
          <b className="font-semibold">{scoreLine(input, tables)}</b>
          {!shownToMembers && !blocked && untaught.length === 0 && (
            <>
              {' '}
              <span>Tap a player to move them.</span>
            </>
          )}
        </p>
        {notice}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">
          {tables.map(({ gameId, playerIds }, i) => {
            const { name, preferredPlayers } = gameNamed(gameId)
            // In the order they joined the group, as the server puts them for members.
            const seats = responses
              .filter(({ playerId }) => playerIds.includes(playerId))
              .map(response => ({
                ...response,
                canTeach: response.ranking.some(ranked => ranked.gameId === gameId && ranked.canTeach),
              }))
            const maybes = seats.filter(({ attendance }) => attendance === 'maybe').length
            const short = warnings.some(
              warning => warning.type === 'off-count' && warning.gameId === gameId && warning.side === 'below-min',
            )
            return (
              <TableCard
                key={gameId}
                number={i + 1}
                gameName={name}
                counts={`${countsText(seats.length, preferredPlayers)}${short && maybes > 0 ? ` · ${maybes} maybe` : ''}`}
                warnings={warningsAt(gameId, warnings)}
              >
                {arrangeSeats(seats).map(seat => {
                  const rank = rankOf(seat, gameId)
                  const maybe = seat.attendance === 'maybe'
                  return (
                    <li key={seat.playerId} className={seatItem}>
                      <MoveButton
                        playerId={seat.playerId}
                        label={[
                          `Move ${seat.displayName}`,
                          ...(maybe ? ['Maybe, if coming'] : []),
                          ...(seat.teaching ? ['teaching'] : []),
                          rank ? `${ordinal(rank)} choice` : 'not ranked',
                        ].join(', ')}
                        onMove={setMoving}
                      >
                        <SeatName name={seat.displayName} you={seat.playerId === id} maybe={maybe} />
                        {seat.teaching && <Teaching />}
                        <span
                          className={`flex-none rounded-sm bg-bg px-2 py-0.5 text-footnote font-semibold ${rank ? '' : 'text-warning'}`}
                        >
                          {rank ? ordinal(rank) : 'Not ranked'}
                        </span>
                      </MoveButton>
                    </li>
                  )
                })}
              </TableCard>
            )
          })}
          {unseated.length > 0 && (
            <section aria-label="Not seated" className="mb-3 overflow-hidden rounded-md bg-surface py-2">
              <h2 className="flex items-center gap-1.5 px-4 pt-1 text-callout font-semibold text-warning">
                <Warning size={18} />
                Not seated
              </h2>
              <ul>
                {unseated.map(({ playerId, displayName, attendance }) => (
                  <li key={playerId}>
                    <MoveButton
                      playerId={playerId}
                      label={`Move ${displayName}${attendance === 'maybe' ? ', Maybe' : ''}, not seated`}
                      onMove={setMoving}
                    >
                      <span className="min-w-0 text-callout wrap-anywhere">{displayName}</span>
                      {attendance === 'maybe' && <MaybeChip>Maybe</MaybeChip>}
                    </MoveButton>
                  </li>
                ))}
              </ul>
              <p className="px-4 pb-1 text-footnote text-ink-muted">
                {unseated.some(hasRoom)
                  ? 'Tap to place them.'
                  : 'No running game they ranked has a free seat. Tap to place them.'}
              </p>
            </section>
          )}
        </div>
        {shownToMembers ? (
          <Footer>
            <button type="button" className={primaryButton} onClick={() => setSharing(true)}>
              Share as text
            </button>
          </Footer>
        ) : (
          <Footer text={published ? 'Members still see the last plan you published.' : undefined}>
            <button
              type="button"
              className={blocked ? blockedButton : primaryButton}
              disabled={blocked || busy !== null}
              onClick={() => publish(tables)}
            >
              {published ? 'Publish changes' : 'Publish to the group'}
            </button>
            {published && (
              <button type="button" className={`${textButton} mt-1 w-full`} onClick={() => setSharing(true)}>
                Share the plan members see
              </button>
            )}
          </Footer>
        )}
      </div>
      {moving && (
        <MovePlayer
          displayName={byId(moving).displayName}
          options={moveOptions(responses, night.suggestions, tables, moving)}
          onMove={moveTo}
          onCancel={closeSheet}
        />
      )}
      {asking === 'unlock' && (
        <ActionSheet
          title="Unlock responses?"
          text={
            published
              ? 'Members stop seeing these tables, and can change their responses again.'
              : 'This plan is discarded, and players can change their responses again.'
          }
          onCancel={() => setAsking(null)}
        >
          <button type="button" className={sheetAction('warning')} onClick={unlock}>
            Unlock responses
          </button>
        </ActionSheet>
      )}
      {asking === 'again' && (
        <ActionSheet
          title="Plan again?"
          text="Starts from the best plan, so any players you moved go back."
          onCancel={() => setAsking(null)}
        >
          <button
            type="button"
            className={sheetAction('accent')}
            onClick={() => {
              setAsking(null)
              void plan(night)
            }}
          >
            <Rotate />
            Plan again
          </button>
        </ActionSheet>
      )}
      {asking === 'leave' && unsaved && (
        <ActionSheet title="Your last changes aren't saved" onCancel={() => setAsking(null)}>
          <button
            type="button"
            className={sheetAction('accent')}
            onClick={() => {
              setAsking(null)
              void save(unsaved)
            }}
          >
            Try again
          </button>
          <button type="button" className={sheetAction('warning')} onClick={() => onClose(night)}>
            Leave without saving
          </button>
        </ActionSheet>
      )}
    </div>
  )
}

const Unlock = ({ onClick }: { onClick: () => void }) => (
  <button
    type="button"
    className="flex min-h-touch-min flex-none items-center text-accent focus-visible:outline-2 focus-visible:outline-focus"
    onClick={onClick}
  >
    Unlock
  </button>
)

/** The bar at the foot of the screen: the one primary action, and what to know before it. */
const Footer = ({ text, children }: { text?: string | undefined; children: ReactNode }) => (
  <div className="border-t border-separator bg-surface px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+--spacing(2))]">
    {text && <p className="pb-2 text-center text-footnote text-ink-muted">{text}</p>}
    {children}
  </div>
)

/** What stands in the way of publishing, or what members will see that is not as it should be (FR-TP-4). */
function Banner({ outside, empty, untaught }: { outside: number; empty: boolean; untaught: string[] }) {
  if (outside === 0 && !empty && untaught.length === 0) return null
  const [bold, rest] =
    outside > 0
      ? outside === 1
        ? ['1 table is outside its player range.', 'Fix it to publish.']
        : [`${outside} tables are outside their player range.`, 'Fix them to publish.']
      : empty
        ? ['Nobody has a seat.', 'Seat players to publish.']
        : [
            untaught.length === 1 ? `${untaught[0]} has no teacher.` : `${untaught.length} tables have no teacher.`,
            'You can publish; players will see this.',
          ]
  return (
    <div role="alert" className="mx-4 mt-3 flex shrink-0 gap-2 rounded-md border-2 border-warning bg-surface p-3 text-callout">
      <span className="flex-none text-warning">
        <Warning />
      </span>
      <span className="min-w-0 wrap-anywhere">
        <b className="font-semibold">{bold}</b> {rest}
      </span>
    </div>
  )
}

function MoveButton({
  playerId,
  label,
  onMove,
  children,
}: {
  playerId: string
  label: string
  onMove: (playerId: string) => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      data-player={playerId}
      aria-label={label}
      aria-haspopup="dialog"
      className={`${seatRow} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus`}
      onClick={() => onMove(playerId)}
    >
      {children}
    </button>
  )
}
