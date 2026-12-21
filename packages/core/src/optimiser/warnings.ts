import { compareGames, sortedYesPlayers } from './score.ts'
import type { MaybePlan, OptimiserInput, Plan, Warning } from './types.ts'

/**
 * The warnings for a plan and its Maybe seating (FR-TP-3): every rule the two together break. Works
 * on any plan, not only a solver's, so a plan edited by hand can be re-checked (FR-TP-4).
 *
 * Order: tables outside their range, then tables with no teacher, then unranked seats, each in
 * tie-break game order (unranked seats then by player id), then Yes players with no seat, then
 * unseated Maybes, each by id. The warning that blocks publishing comes first.
 */
export function planWarnings(input: OptimiserInput, plan: Plan, maybes: MaybePlan): Warning[] {
  const players = new Map(input.players.map((p) => [p.id, p]))
  const games = [...input.games].sort(compareGames)
  const seatedAt = (gameId: string) =>
    [...plan.tables, ...maybes.tables].filter((t) => t.gameId === gameId).flatMap((t) => t.playerIds).sort()
  const offCount: Warning[] = []
  const noTeacher: Warning[] = []
  const unranked: Warning[] = []
  for (const game of games) {
    const seated = seatedAt(game.id)
    if (seated.length === 0) continue
    const confirmed = seated.filter((id) => players.get(id)?.attendance === 'yes')
    if (confirmed.length < game.minPlayers) {
      offCount.push({ type: 'off-count', gameId: game.id, side: 'below-min', confirmed: confirmed.length, min: game.minPlayers })
    }
    if (seated.length > game.maxPlayers) {
      offCount.push({ type: 'off-count', gameId: game.id, side: 'above-max', seated: seated.length, max: game.maxPlayers })
    }
    const taught = confirmed.some((id) => players.get(id)?.ranking.some((r) => r.gameId === game.id && r.canTeach))
    if (!taught) noTeacher.push({ type: 'no-teacher', gameId: game.id })
    for (const id of seated) {
      if (!players.get(id)?.ranking.some((r) => r.gameId === game.id)) {
        unranked.push({ type: 'unranked-seat', gameId: game.id, playerId: id })
      }
    }
  }
  const seated = new Set(plan.tables.flatMap((t) => t.playerIds))
  const unseated = [
    ...sortedYesPlayers(input).filter((p) => !seated.has(p.id)).map((p): Warning => ({ type: 'yes-unseated', playerId: p.id })),
    ...[...maybes.unseated].sort().map((id): Warning => ({ type: 'maybe-unseated', playerId: id })),
  ]
  return [...offCount, ...noTeacher, ...unranked, ...unseated]
}

/** A plan cannot be published while any table is outside its range (FR-TP-4); other warnings allow it. */
export function blocksPublishing(warning: Warning): boolean {
  return warning.type === 'off-count'
}
