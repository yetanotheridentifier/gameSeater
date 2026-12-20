/**
 * fast-check generators of optimiser inputs, for the property tests. Test-only: not exported from the
 * package.
 *
 * Every generated input is feasible by construction. The generator first plants a seating: the Yes
 * players split into tables of 2 to 4, each table at its own game, with bounds that admit that size
 * and one member who ranked the game and can teach it. Decoy games and random rankings, teach flags
 * and Maybe players are laid over the top, so the optimum is usually not the planted seating.
 * Creation times are drawn from a small range so that ties on them, and so the game id tie-break,
 * come up often.
 */
import fc from 'fast-check'
import type { OptimiserInput, OptimiserPlayer, Weights } from './types.ts'

export interface InputShape {
  /** Most Yes players in an input. */
  maxYesPlayers: number
  /** Most games that are not planted tables. */
  maxDecoyGames: number
  /** Most Maybe players. */
  maxMaybePlayers: number
}

const weightsArb: fc.Arbitrary<Weights | undefined> = fc.constantFrom<Weights | undefined>(
  undefined,
  { deviation: 0.5, unranked: 100 },
  { deviation: 1, unranked: 100 },
  { deviation: 3, unranked: 10 },
)

/** Table sizes of 2 to 4 whose sum is at most `max`. */
function tableSizesArb(max: number): fc.Arbitrary<number[]> {
  return fc
    .array(fc.integer({ min: 2, max: 4 }), { minLength: 1, maxLength: Math.floor(max / 2) })
    .map((sizes) => {
      const kept: number[] = []
      let total = 0
      for (const size of sizes) {
        if (total + size > max) break
        kept.push(size)
        total += size
      }
      return kept
    })
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i)
const permutation = (n: number) => fc.shuffledSubarray(range(n), { minLength: n, maxLength: n })

export function inputArb(shape: InputShape): fc.Arbitrary<OptimiserInput> {
  return fc
    .record({
      sizes: tableSizesArb(shape.maxYesPlayers),
      decoys: fc.integer({ min: 0, max: shape.maxDecoyGames }),
      maybes: fc.integer({ min: 0, max: shape.maxMaybePlayers }),
    })
    .chain(({ sizes, decoys, maybes }) => {
      const yesCount = sizes.reduce((a, b) => a + b, 0)
      const gameCount = sizes.length + decoys
      const playerCount = yesCount + maybes
      const boundsArb = fc.record({
        minBelow: fc.integer({ min: 0, max: 2 }),
        maxAbove: fc.integer({ min: 0, max: 2 }),
        preferredAt: fc.integer({ min: 0, max: 4 }),
        decoySize: fc.integer({ min: 2, max: 5 }),
      })
      const rankingArb = fc.record({
        order: fc.shuffledSubarray(range(gameCount)),
        teaches: fc.array(fc.boolean(), { minLength: gameCount, maxLength: gameCount }),
      })
      return fc.record({
        sizes: fc.constant(sizes),
        bounds: fc.array(boundsArb, { minLength: gameCount, maxLength: gameCount }),
        createdAt: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: gameCount, maxLength: gameCount }),
        rankings: fc.array(rankingArb, { minLength: playerCount, maxLength: playerCount }),
        // Player ids and game ids are shuffled, so the planted seating is not in id order.
        playerIds: permutation(playerCount),
        gameIds: permutation(gameCount),
        weights: weightsArb,
      })
    })
    .map(({ sizes, bounds, createdAt, rankings, playerIds, gameIds, weights }) => {
      const gameId = (g: number) => `g${gameIds[g]}`
      const playerId = (p: number) => `p${playerIds[p]}`
      const games = bounds.map((b, g) => {
        // Planted game g holds a table of sizes[g]; a decoy takes a size of its own.
        const size = sizes[g] ?? b.decoySize
        const minPlayers = Math.max(2, size - b.minBelow)
        const maxPlayers = size + b.maxAbove
        const preferredPlayers = Math.min(maxPlayers, minPlayers + b.preferredAt)
        return { id: gameId(g), createdAt: createdAt[g] ?? 0, preferredPlayers, minPlayers, maxPlayers }
      })
      // The first player of each planted table teaches its game.
      const plantedTeacher = new Map<number, number>()
      let next = 0
      sizes.forEach((size, g) => {
        plantedTeacher.set(next, g)
        next += size
      })
      const yesCount = next
      const players: OptimiserPlayer[] = rankings.map((r, p) => {
        const order = [...r.order]
        const taught = plantedTeacher.get(p)
        if (taught !== undefined && !order.includes(taught)) order.push(taught)
        return {
          id: playerId(p),
          attendance: p < yesCount ? 'yes' : 'maybe',
          ranking: order.map((g, i) => ({
            gameId: gameId(g),
            rank: i + 1,
            canTeach: g === taught || (r.teaches[g] ?? false),
          })),
        }
      })
      return weights ? { players, games, weights } : { players, games }
    })
}

export interface AnyInputShape {
  /** Most Yes players in an input; there is always at least one. */
  maxYesPlayers: number
  /** Most games; there is always at least one. */
  maxGames: number
  /** Most Maybe players. */
  maxMaybePlayers: number
}

/**
 * Inputs with no seating planted, for the softened re-solve: random bounds (min 2 to 4, max up to 2
 * above it), random rankings, and "Can teach" on about one ranked game in five. Many have no plan
 * under the hard rules (no teacher for a game, or players that do not fit the bounds); some do.
 */
export function anyInputArb(shape: AnyInputShape): fc.Arbitrary<OptimiserInput> {
  return fc
    .record({
      yes: fc.integer({ min: 1, max: shape.maxYesPlayers }),
      maybes: fc.integer({ min: 0, max: shape.maxMaybePlayers }),
      games: fc.integer({ min: 1, max: shape.maxGames }),
    })
    .chain(({ yes, maybes, games }) => {
      const perGame = <T>(arb: fc.Arbitrary<T>) => fc.array(arb, { minLength: games, maxLength: games })
      const rankingArb = fc.record({
        order: fc.shuffledSubarray(range(games)),
        teaches: perGame(fc.integer({ min: 0, max: 4 }).map((n) => n === 0)),
      })
      return fc.record({
        yes: fc.constant(yes),
        bounds: perGame(
          fc.record({
            min: fc.integer({ min: 2, max: 4 }),
            above: fc.integer({ min: 0, max: 2 }),
            preferredAt: fc.integer({ min: 0, max: 2 }),
          }),
        ),
        createdAt: perGame(fc.integer({ min: 0, max: 3 })),
        rankings: fc.array(rankingArb, { minLength: yes + maybes, maxLength: yes + maybes }),
        weights: weightsArb,
      })
    })
    .map(({ yes, bounds, createdAt, rankings, weights }) => {
      const games = bounds.map((b, g) => ({
        id: `g${g}`,
        createdAt: createdAt[g] ?? 0,
        minPlayers: b.min,
        maxPlayers: b.min + b.above,
        preferredPlayers: b.min + Math.min(b.above, b.preferredAt),
      }))
      const players: OptimiserPlayer[] = rankings.map((r, p) => ({
        id: p < yes ? `p${p}` : `m${p - yes}`,
        attendance: p < yes ? 'yes' : 'maybe',
        ranking: r.order.map((g, i) => ({ gameId: `g${g}`, rank: i + 1, canTeach: r.teaches[g] ?? false })),
      }))
      return weights ? { players, games, weights } : { players, games }
    })
}

/** The same input with its players, games and every ranking listed in a different order. */
export function reorderedArb(input: OptimiserInput): fc.Arbitrary<OptimiserInput> {
  const all = <T>(xs: T[]) => fc.shuffledSubarray(xs, { minLength: xs.length, maxLength: xs.length })
  return fc
    .record({ players: all(input.players), games: all(input.games) })
    .map(({ players, games }) => ({
      ...input,
      games,
      players: players.map((p) => ({ ...p, ranking: [...p.ranking].reverse() })),
    }))
}
