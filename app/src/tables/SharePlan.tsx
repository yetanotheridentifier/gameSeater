import {
  nightLink,
  planExportText,
  planInput,
  unseatedPlayers,
  type NightDetail as Night,
  type NightResponses,
  type PlanTable,
  type PublishedTable,
} from '@gameseater/core'
import { Fragment, useEffect, useState } from 'react'
import { Copy, Share } from '../icons.tsx'
import type { NightsApi } from '../nights/Nights.tsx'
import type { StoredPlayer } from '../player.ts'
import ScreenHeader from '../ScreenHeader.tsx'
import { copyText, shareText } from '../shareLink.ts'
import { primaryButton, secondaryButton, toast } from '../ui.ts'

type Props = {
  player: StoredPlayer
  night: Night
  api: Pick<NightsApi, 'getPlan' | 'getPlanning' | 'getResponses'>
  onBack: () => void
}

type NotSeated = { displayName: string; maybe: boolean }[]
/** What was last published as the group sees it, who has no seat in it, and whether it replaced a plan they had. */
type Loaded = { tables: PublishedTable[]; notSeated: NotSeated; updated: boolean } | null

/** Everyone still coming who has no seat in the published plan. Someone who has left is not among the replies. */
function notSeatedIn(published: PlanTable[], replies: NightResponses, night: Night): NotSeated {
  return unseatedPlayers(planInput(replies, night.suggestions), published).map(playerId => {
    const { displayName, attendance } = replies.find(reply => reply.playerId === playerId)!
    return { displayName, maybe: attendance === 'maybe' }
  })
}

/**
 * S11, for the organiser and group admins: the published plan as text, to copy or hand to the share sheet
 * (FR-TP-6). The text is made when the screen opens, so a tap can call the share sheet at once: iOS
 * refuses it after any wait. It comes from the plan members see, never from a draft. Who has no seat is
 * worked out here from the replies, which only those who manage the night are given.
 */
export default function SharePlan({ player, night, api, onBack }: Props) {
  const { id, secret } = player
  /** Undefined until loaded; null when nothing is published any more. */
  const [loaded, setLoaded] = useState<Loaded>()
  const [failed, setFailed] = useState(false)
  const [said, setSaid] = useState<'copied' | 'refused' | null>(null)

  useEffect(() => {
    let current = true
    const credentials = { id, secret }
    Promise.all([
      api.getPlan(credentials, night.id),
      api.getPlanning(credentials, night.id),
      api.getResponses(credentials, night.id),
    ]).then(
      ([tables, { plan, updatedPlan }, replies]) => {
        if (!current) return
        const published = plan?.published
        setLoaded(
          tables && published
            ? { tables, notSeated: notSeatedIn(published, replies, night), updated: updatedPlan === true }
            : null,
        )
      },
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [api, id, secret, night])

  // A night with a plan to share is locked, so it has its date and place.
  const { startsAt, location } = night
  const text =
    loaded &&
    startsAt !== null &&
    location !== null &&
    planExportText(
      { groupName: night.groupName, startsAt, location, link: nightLink(window.location.origin, night.id) },
      loaded.tables,
      loaded.notSeated,
      loaded.updated,
      night.timeZone,
    )

  const tell = (copied: boolean, refused = false) => setSaid(copied ? 'copied' : refused ? 'refused' : null)

  return (
    <div data-full-screen className="flex h-full flex-col">
      <ScreenHeader title="Share plan" onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4">
        {text && (
          <>
            <div
              data-testid="plan-text"
              className="rounded-md bg-surface p-4 text-body wrap-anywhere whitespace-pre-wrap select-text"
            >
              {text.split('\n').map((line, i) => (
                // The lines are fixed text, so the position is its own key. The text is kept as it is
                // shared, line breaks included, so selecting it copies the same.
                <Fragment key={i}>
                  {i > 0 && '\n'}
                  <span className={isHeading(line, i, loaded?.updated === true) ? 'font-semibold' : ''}>{line}</span>
                </Fragment>
              ))}
            </div>
            <p className="px-1 pt-3 text-footnote text-ink-muted">Only group members can open the link.</p>
          </>
        )}
        {loaded === null && (
          <p className="px-2 pt-8 text-center text-body text-ink-muted">No tables are published now.</p>
        )}
        {failed && (
          <div role="status" className={toast}>
            Couldn&apos;t load the plan. Check your connection.
          </div>
        )}
      </div>
      {said === 'copied' && (
        <div role="status" className={`${toast} mx-4 mb-3 shrink-0`}>
          Copied. Paste it into your group chat.
        </div>
      )}
      {said === 'refused' && (
        <div role="status" className={`${toast} mx-4 mb-3 shrink-0`}>
          Couldn&apos;t copy. Press and hold the text to copy it.
        </div>
      )}
      <div className="flex gap-3 border-t border-separator bg-surface px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+--spacing(2))]">
        <button
          type="button"
          className={secondaryButton}
          disabled={!text}
          onClick={async () => text && tell(await copyText(text), true)}
        >
          <span className="flex items-center gap-2">
            <Copy />
            Copy
          </span>
        </button>
        <button
          type="button"
          className={primaryButton}
          disabled={!text}
          // Straight from the tap, with the text already made.
          onClick={async () => text && tell(await shareText(text))}
        >
          <span className="flex items-center gap-2">
            <Share />
            Share
          </span>
        </button>
      </div>
    </div>
  )
}

/** "Updated plan", the group and time, and each table's name are set bold, as the designs show. */
const isHeading = (line: string, i: number, updated: boolean) =>
  i === (updated ? 1 : 0) || (updated && i === 0) || /^Table \d+: /.test(line)
