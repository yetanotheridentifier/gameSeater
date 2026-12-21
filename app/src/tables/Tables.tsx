import { nightTime, type NightDetail as Night, type PublishedPlan } from '@gameseater/core'
import { useEffect, useState } from 'react'
import type { NightsApi } from '../nights/Nights.tsx'
import type { StoredPlayer } from '../player.ts'
import ScreenHeader from '../ScreenHeader.tsx'
import { toast } from '../ui.ts'
import { countsText } from './planText.ts'
import TableCard, { seatItem, SeatName, seatRow, Teaching } from './TableCard.tsx'

const NO_TEACHER = 'No teacher: someone will need to learn the rules first'

/**
 * S10 as every member sees it once the plan is published (FR-TP-7): each table, their own first and
 * highlighted, who teaches and who may not come. The server sends nobody's picks here.
 */
export default function Tables({
  player,
  night,
  api,
  onBack,
}: {
  player: StoredPlayer
  night: Night
  api: Pick<NightsApi, 'getPlan'>
  onBack: () => void
}) {
  const { id, secret } = player
  /** Undefined until loaded; null when no plan is published any more. */
  const [plan, setPlan] = useState<PublishedPlan>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    api.getPlan({ id, secret }, night.id).then(
      loaded => current && setPlan(loaded),
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [api, id, secret, night.id])

  return (
    <div className="flex h-full flex-col">
      <ScreenHeader title="Tables" onBack={onBack} />
      <p className="px-4 py-3 text-callout wrap-anywhere text-ink-muted">
        {`${night.groupName} · ${nightTime(night.startsAt).date} · ${night.location}`}
      </p>
      {failed && (
        <div role="status" className={`${toast} mx-4`}>
          Couldn&apos;t load the tables. Check your connection.
        </div>
      )}
      {plan === null && (
        <p className="m-auto px-6 text-center text-body text-ink-muted">No tables are published now. Check back later.</p>
      )}
      {plan && (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">
          {[...plan]
            .sort((a, b) => Number(b.yours) - Number(a.yours))
            .map(({ number, gameName, preferredPlayers, yours, players }) => (
              <TableCard
                key={number}
                number={number}
                gameName={gameName}
                counts={countsText(players.length, preferredPlayers)}
                yours={yours}
                warnings={players.some(({ teaching }) => teaching) ? [] : [NO_TEACHER]}
              >
                {players.map(({ displayName, you, maybe, teaching }, i) => (
                  // Two players can share a name, and a member is not told which is which.
                  <li key={i} className={`${seatItem} ${seatRow}`}>
                    <SeatName name={displayName ?? 'Former player'} you={you} maybe={maybe} />
                    {teaching && <Teaching />}
                  </li>
                ))}
              </TableCard>
            ))}
        </div>
      )}
    </div>
  )
}
