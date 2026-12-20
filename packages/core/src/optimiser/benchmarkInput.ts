/**
 * A deterministic input of the size the spec sets as the performance target, 30 Yes players and 15
 * games, plus 8 Maybes for stage 2. The performance test solves it, and the app's dev page loads it
 * so the same solve can be timed on a phone.
 *
 * Generated from a seed with a small PRNG (mulberry32), so a seed always gives the same input on
 * every runtime. The input is feasible by construction: the 30 players are planted at 8 tables
 * (six of 4 and two of 3), each with a teacher and bounds that admit its size, and the other 7
 * games are decoys. Every player ranks between 5 and 15 games in random order, and ticks "Can
 * teach" on about a quarter of them. Preferred counts are 3 to 5 with the suggestion defaults
 * (preferred - 1 to + 1, never below 2) as bounds. Creation times fall in a small range so ties on
 * them come up. Ids are shuffled, so the planted seating is not in id order.
 */
import type { OptimiserGame, OptimiserInput, OptimiserPlayer } from './types.ts'

export const BENCHMARK_PLAYERS = 30
export const BENCHMARK_GAMES = 15
export const BENCHMARK_MAYBES = 8
const PLANTED_SIZES = [4, 4, 4, 4, 4, 4, 3, 3]

/** mulberry32: a 32-bit PRNG, uniform in [0, 1). */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function benchmarkInput(seed: number): OptimiserInput {
  const random = prng(seed)
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1))
  const shuffle = <T>(xs: T[]): T[] => {
    const out = [...xs]
    for (let i = out.length - 1; i > 0; i--) {
      const j = int(0, i)
      ;[out[i], out[j]] = [out[j] as T, out[i] as T]
    }
    return out
  }
  const range = (n: number) => Array.from({ length: n }, (_, i) => i)
  const gameIds = shuffle(range(BENCHMARK_GAMES))
  const playerIds = shuffle(range(BENCHMARK_PLAYERS))

  const games: OptimiserGame[] = range(BENCHMARK_GAMES).map((g) => {
    const preferredPlayers = PLANTED_SIZES[g] ?? int(3, 5)
    return {
      id: `g${gameIds[g]}`,
      createdAt: int(0, 5),
      preferredPlayers,
      minPlayers: Math.max(2, preferredPlayers - 1),
      maxPlayers: preferredPlayers + 1,
    }
  })

  // Player p's planted game, and which players teach it (the first at each planted table).
  const plantedGame: number[] = []
  const teachesPlanted = new Set<number>()
  PLANTED_SIZES.forEach((size, g) => {
    teachesPlanted.add(plantedGame.length)
    for (let i = 0; i < size; i++) plantedGame.push(g)
  })

  const players: OptimiserPlayer[] = range(BENCHMARK_PLAYERS).map((p) => {
    const planted = plantedGame[p] ?? 0
    const order = shuffle(range(BENCHMARK_GAMES)).slice(0, int(5, BENCHMARK_GAMES))
    // The planted teacher must have ranked their game to teach it.
    if (teachesPlanted.has(p) && !order.includes(planted)) order.push(planted)
    return {
      id: `p${playerIds[p]}`,
      attendance: 'yes',
      ranking: order.map((g, i) => ({
        gameId: `g${gameIds[g]}`,
        rank: i + 1,
        canTeach: (teachesPlanted.has(p) && g === planted) || random() < 0.25,
      })),
    }
  })
  // The Maybes come after the Yes players in the PRNG sequence, so the Yes players and games are the
  // same whatever BENCHMARK_MAYBES is. Each ranks 3 to 8 games and can teach none that counts.
  const maybes: OptimiserPlayer[] = range(BENCHMARK_MAYBES).map((m) => ({
    id: `m${m}`,
    attendance: 'maybe',
    ranking: shuffle(range(BENCHMARK_GAMES))
      .slice(0, int(3, 8))
      .map((g, i) => ({ gameId: `g${gameIds[g]}`, rank: i + 1, canTeach: false })),
  }))
  return { players: [...players, ...maybes], games }
}
