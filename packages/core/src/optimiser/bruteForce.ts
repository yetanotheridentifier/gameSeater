/**
 * The brute-force reference solver for stage 1: the oracle the HiGHS solver is tested against.
 *
 * It enumerates every seating of the Yes players, one game each, keeps those that meet the hard
 * constraints, and returns the one with the lowest objective. It is written to be obviously right
 * rather than fast, so it refuses more than 8 Yes players. The only shortcuts skip branches that
 * cannot matter: one that overfills a table; one whose seat costs so far, plus each remaining
 * player's cheapest seat, already reach the best total found (every term of the objective is
 * non-negative); and one that can no longer meet the hard rules, because a table is short of its
 * minimum by more players than are left, or has no teacher and nobody left can teach its game.
 *
 * Tie-break: players are taken in id order and games in tie-break order (creation time, then id), and
 * seatings are enumerated depth first, so they come out in lexicographic order of "game index per
 * player". Only a strictly better score replaces the best so far, so among equally good seatings the
 * lexicographically first wins: the player with the smallest id gets the earliest-created game that
 * any optimal plan allows them, then the next player, and so on.
 *
 * When no seating meets the hard constraints, it gives the softened optimum instead (see
 * `bruteForceSoftened`).
 */
import { scoreSeating, sortedGames, sortedMaybePlayers, sortedYesPlayers, tablesOf } from './score.ts'
import { seatingViolations } from './softening.ts'
import {
  DEFAULT_WEIGHTS,
  type MaybePlan,
  type OptimiserInput,
  type Plan,
  type Score,
  type Stage1Result,
  type Stage1Solver,
  type Stage2Solver,
} from './types.ts'

export const MAX_BRUTE_FORCE_PLAYERS = 8

/** Two totals closer than this are equal: scores are sums of small integers and λ multiples. */
const EPSILON = 1e-9

/** Whether a seating of the Yes players (id to game id) meets every stage 1 hard constraint. */
export function isFeasibleSeating(input: OptimiserInput, seating: ReadonlyMap<string, string>): boolean {
  const players = new Map(input.players.map((p) => [p.id, p]))
  for (const p of sortedYesPlayers(input)) if (!seating.has(p.id)) return false
  for (const game of input.games) {
    const seated = [...seating].filter(([, g]) => g === game.id).map(([id]) => players.get(id))
    if (seated.length === 0) continue
    if (seated.some((p) => p?.attendance !== 'yes')) return false
    if (seated.length < game.minPlayers || seated.length > game.maxPlayers) return false
    const hasTeacher = seated.some((p) => p?.ranking.some((r) => r.gameId === game.id && r.canTeach))
    if (!hasTeacher) return false
  }
  return true
}

export function bruteForceStage1(input: OptimiserInput): Stage1Result {
  const players = sortedYesPlayers(input)
  if (players.length > MAX_BRUTE_FORCE_PLAYERS) {
    throw new Error(`brute force handles at most ${MAX_BRUTE_FORCE_PLAYERS} Yes players`)
  }
  if (players.length > 0 && input.games.length === 0) return { status: 'no-games' }
  return bruteForceHard(input) ?? bruteForceSoftened(input)
}

/** The optimum under the hard rules, or undefined when no seating meets them. */
function bruteForceHard(input: OptimiserInput): Stage1Result | undefined {
  const players = sortedYesPlayers(input)
  const games = sortedGames(input)
  const weights = input.weights ?? DEFAULT_WEIGHTS
  // seatCost[i][g]: player i's rank for game g, or M if they did not rank it.
  const seatCost = players.map((p) =>
    games.map((game) => p.ranking.find((r) => r.gameId === game.id)?.rank ?? weights.unranked),
  )
  // restCost[i]: the least the players from i on can add in seat costs, each at their cheapest game.
  const restCost = players.map(() => 0)
  for (let i = players.length - 1; i >= 0; i--) {
    restCost[i] = Math.min(...(seatCost[i] ?? [])) + (restCost[i + 1] ?? 0)
  }
  // canTeachFrom[i][g]: whether a player from i on ranked game g and can teach it.
  const teaches = players.map((p) => games.map((game) => p.ranking.some((r) => r.gameId === game.id && r.canTeach)))
  const canTeachFrom = players.map(() => games.map(() => false))
  for (let i = players.length - 1; i >= 0; i--) {
    canTeachFrom[i] = games.map((_, g) => (teaches[i]?.[g] ?? false) || (canTeachFrom[i + 1]?.[g] ?? false))
  }
  const counts = games.map(() => 0)
  const teachers = games.map(() => 0)
  const seating = new Map<string, string>()
  let best: { seating: Map<string, string>; score: Score } | undefined

  /** Whether the players from i on can no longer make the seating so far meet the hard rules. */
  const cannotBeFeasible = (i: number): boolean => {
    let short = 0
    for (let g = 0; g < games.length; g++) {
      const count = counts[g] ?? 0
      if (count === 0) continue
      short += Math.max(0, (games[g]?.minPlayers ?? 0) - count)
      if ((teachers[g] ?? 0) === 0 && !(canTeachFrom[i]?.[g] ?? false)) return true
    }
    // Each player still to seat fills at most one missing seat.
    return short > players.length - i
  }

  const visit = (i: number, partialCost: number) => {
    // Every term of the objective is non-negative, so the seat costs so far plus the cheapest seats
    // of everyone left are a lower bound on the total: a branch that cannot be strictly better than
    // the best so far is skipped, as is one with no seating that meets the hard rules.
    if (best && partialCost + (restCost[i] ?? 0) >= best.score.total - EPSILON) return
    if (cannotBeFeasible(i)) return
    const player = players[i]
    if (!player) {
      if (!isFeasibleSeating(input, seating)) return
      const score = scoreSeating(input, seating)
      if (!best || score.total < best.score.total - EPSILON) best = { seating: new Map(seating), score }
      return
    }
    games.forEach((game, g) => {
      // A table already at its maximum can take nobody else.
      if ((counts[g] ?? 0) >= game.maxPlayers) return
      const teacher = teaches[i]?.[g] ? 1 : 0
      counts[g] = (counts[g] ?? 0) + 1
      teachers[g] = (teachers[g] ?? 0) + teacher
      seating.set(player.id, game.id)
      visit(i + 1, partialCost + (seatCost[i]?.[g] ?? 0))
      seating.delete(player.id)
      teachers[g] = (teachers[g] ?? 0) - teacher
      counts[g] = (counts[g] ?? 0) - 1
    })
  }
  visit(0, 0)

  if (!best) return undefined
  return { status: 'optimal', plan: { tables: tablesOf(input, best.seating), score: best.score } }
}

/**
 * With no seating meeting the hard rules: every seating of the Yes players, compared on the seats
 * outside a table's range, then the tables with no Yes teacher, then the objective, the first of
 * the best in tie-break order. It compares the three in that order directly rather than through the
 * HiGHS solver's penalties, so it checks that the penalties are large enough. The only shortcut: seats
 * over a maximum only grow as players are added, so a branch already over by more than the best
 * seating's off-range seats is skipped.
 */
function bruteForceSoftened(input: OptimiserInput): Stage1Result {
  const players = sortedYesPlayers(input)
  const games = sortedGames(input)
  const counts = games.map(() => 0)
  const seating = new Map<string, string>()
  let best: { seating: Map<string, string>; key: [number, number, number]; score: Score } | undefined

  const better = (a: [number, number, number], b: [number, number, number]) =>
    a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] < b[2] - EPSILON)))

  const visit = (i: number, overMax: number) => {
    if (best && overMax > best.key[0]) return
    const player = players[i]
    if (!player) {
      const { offCountSeats, untaughtTables } = seatingViolations(input, seating)
      const score = scoreSeating(input, seating)
      const key: [number, number, number] = [offCountSeats, untaughtTables, score.total]
      if (!best || better(key, best.key)) best = { seating: new Map(seating), key, score }
      return
    }
    games.forEach((game, g) => {
      const over = (counts[g] ?? 0) >= game.maxPlayers ? 1 : 0
      counts[g] = (counts[g] ?? 0) + 1
      seating.set(player.id, game.id)
      visit(i + 1, overMax + over)
      seating.delete(player.id)
      counts[g] = (counts[g] ?? 0) - 1
    })
  }
  visit(0, 0)

  // Every Yes player can sit somewhere, as there is at least one game, so there is always a best.
  if (!best) throw new Error('brute force found no seating')
  return { status: 'optimal', plan: { tables: tablesOf(input, best.seating), score: best.score } }
}

export const bruteForceSolver: Stage1Solver = {
  solve: (input) => Promise.resolve(bruteForceStage1(input)),
}

export const MAX_BRUTE_FORCE_MAYBES = 6

/**
 * The brute-force reference solver for stage 2. With stage 1's plan fixed, it enumerates every way
 * to seat the Maybes: each at a running game they ranked with a seat left, or unseated. It keeps the
 * seating that seats the most Maybes, then the one with the least rank sum.
 *
 * Tie-break, as in stage 1: Maybes are taken in id order, each one's choices in tie-break game order
 * with "unseated" last, and only a strictly better seating replaces the best so far. So among equally
 * good seatings the lexicographically first wins: the Maybe with the smallest id gets the
 * earliest-created game any optimal seating allows them, a seat rather than none if any optimal
 * seating gives them one, and so on.
 */
export function bruteForceStage2(input: OptimiserInput, stage1: Plan): MaybePlan {
  const maybes = sortedMaybePlayers(input)
  if (maybes.length > MAX_BRUTE_FORCE_MAYBES) {
    throw new Error(`brute force handles at most ${MAX_BRUTE_FORCE_MAYBES} Maybes`)
  }
  const games = sortedGames(input)
  // Seats left at each game: its maximum less stage 1's players, and none at a game that does not
  // run or that a softened stage 1 has already filled past its maximum.
  const room = games.map((game) => {
    const table = stage1.tables.find((t) => t.gameId === game.id)
    return table ? Math.max(0, game.maxPlayers - table.playerIds.length) : 0
  })
  // Each Maybe's choices: [game index, rank] for every running game they ranked, in game order.
  const choices = maybes.map((m) =>
    games.flatMap((game, g): [number, number][] => {
      const rank = m.ranking.find((r) => r.gameId === game.id)?.rank
      return rank !== undefined && (room[g] ?? 0) > 0 ? [[g, rank]] : []
    }),
  )
  const seating = new Map<string, string>()
  let best: { seating: Map<string, string>; seated: number; rankSum: number } | undefined

  const visit = (i: number, seated: number, rankSum: number) => {
    const maybe = maybes[i]
    if (!maybe) {
      const better = !best || seated > best.seated || (seated === best.seated && rankSum < best.rankSum)
      if (better) best = { seating: new Map(seating), seated, rankSum }
      return
    }
    for (const [g, rank] of choices[i] ?? []) {
      if ((room[g] ?? 0) === 0) continue
      room[g] = (room[g] ?? 0) - 1
      seating.set(maybe.id, games[g]?.id ?? '')
      visit(i + 1, seated + 1, rankSum + rank)
      seating.delete(maybe.id)
      room[g] = (room[g] ?? 0) + 1
    }
    visit(i + 1, seated, rankSum)
  }
  visit(0, 0, 0)

  const chosen = best?.seating ?? new Map<string, string>()
  return {
    tables: tablesOf(input, chosen),
    unseated: maybes.filter((m) => !chosen.has(m.id)).map((m) => m.id),
    rankSum: best?.rankSum ?? 0,
  }
}
export const bruteForceStage2Solver: Stage2Solver = {
  solve: (input, stage1) => Promise.resolve(bruteForceStage2(input, stage1)),
}
