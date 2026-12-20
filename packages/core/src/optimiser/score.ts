import {
  DEFAULT_WEIGHTS,
  type OptimiserGame,
  type OptimiserInput,
  type OptimiserPlayer,
  type Score,
  type Table,
} from './types.ts'

/** Code-unit order, so the result never depends on the runtime's locale. */
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Tie-break order of games: creation time, earliest first, then game id. */
export function compareGames(a: OptimiserGame, b: OptimiserGame): number {
  return a.createdAt - b.createdAt || compareIds(a.id, b.id)
}

export function sortedGames(input: OptimiserInput): OptimiserGame[] {
  return [...input.games].sort(compareGames)
}

/** Yes players in tie-break order: by player id. */
export function sortedYesPlayers(input: OptimiserInput): OptimiserPlayer[] {
  return input.players.filter((p) => p.attendance === 'yes').sort((a, b) => compareIds(a.id, b.id))
}

/** Maybe players in tie-break order: by player id. */
export function sortedMaybePlayers(input: OptimiserInput): OptimiserPlayer[] {
  return input.players.filter((p) => p.attendance === 'maybe').sort((a, b) => compareIds(a.id, b.id))
}

/**
 * Scores a stage 1 seating (Yes player id to game id) under the spec objective. Counts only the
 * players in the seating, so stage 1's deviation counts Yes players alone. A seat at an unranked game
 * adds M and nothing to the rank sum. A game with nobody seated does not run and costs nothing.
 */
export function scoreSeating(input: OptimiserInput, seating: ReadonlyMap<string, string>): Score {
  const weights = input.weights ?? DEFAULT_WEIGHTS
  const players = new Map(input.players.map((p) => [p.id, p]))
  const counts = new Map<string, number>()
  let rankSum = 0
  let unrankedSeats = 0
  for (const [playerId, gameId] of seating) {
    counts.set(gameId, (counts.get(gameId) ?? 0) + 1)
    const ranked = players.get(playerId)?.ranking.find((r) => r.gameId === gameId)
    if (ranked) rankSum += ranked.rank
    else unrankedSeats += 1
  }
  let deviation = 0
  for (const game of input.games) {
    const count = counts.get(game.id) ?? 0
    if (count > 0) deviation += Math.abs(count - game.preferredPlayers)
  }
  return {
    rankSum,
    deviation,
    unrankedSeats,
    total: rankSum + weights.deviation * deviation + weights.unranked * unrankedSeats,
  }
}

/** The running tables of a seating, in tie-break game order, each with its players sorted by id. */
export function tablesOf(input: OptimiserInput, seating: ReadonlyMap<string, string>): Table[] {
  const tables: Table[] = []
  for (const game of sortedGames(input)) {
    const playerIds = [...seating].filter(([, g]) => g === game.id).map(([p]) => p).sort(compareIds)
    if (playerIds.length > 0) tables.push({ gameId: game.id, playerIds })
  }
  return tables
}
