import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { inputArb } from './arbitraries.ts'
import { bruteForceSolver, bruteForceStage1, isFeasibleSeating, MAX_BRUTE_FORCE_PLAYERS } from './bruteForce.ts'
import { scoreSeating, sortedGames, sortedYesPlayers } from './score.ts'
import { ORACLE_SHAPE, solverContract } from './solverContract.ts'
import type { OptimiserInput } from './types.ts'

// The oracle passes every fixture and every property, which is what makes the fixtures and
// properties trustworthy for the HiGHS solver.
solverContract('brute force', bruteForceSolver, {
  shape: ORACLE_SHAPE,
  numRuns: 60,
  compareWithOracle: false,
  expectFail: false,
})

/** A Yes-player seating as game indices in tie-break order, players in id order. */
function vectorOf(input: OptimiserInput, seating: Map<string, string>): number[] {
  const games = sortedGames(input).map((g) => g.id)
  return sortedYesPlayers(input).map((p) => games.indexOf(seating.get(p.id) ?? ''))
}

function lexCompare(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return (a[i] ?? 0) - (b[i] ?? 0)
  return 0
}

describe('brute force oracle', () => {
  it(`refuses more than ${MAX_BRUTE_FORCE_PLAYERS} Yes players`, () => {
    const players = Array.from({ length: MAX_BRUTE_FORCE_PLAYERS + 1 }, (_, i) => ({
      id: `p${i}`,
      attendance: 'yes' as const,
      ranking: [],
    }))
    expect(() => bruteForceStage1({ players, games: [] })).toThrow(/at most 8 Yes players/)
  })

  it('no feasible seating scores better, and none as good comes earlier in tie-break order', () => {
    const withSeating = inputArb(ORACLE_SHAPE).chain((input) => {
      const yesCount = input.players.filter((p) => p.attendance === 'yes').length
      const gameIndex = fc.nat({ max: input.games.length - 1 })
      return fc.tuple(fc.constant(input), fc.array(gameIndex, { minLength: yesCount, maxLength: yesCount }))
    })
    fc.assert(
      fc.property(withSeating, ([input, indices]) => {
        const games = sortedGames(input)
        const seating = new Map(sortedYesPlayers(input).map((p, i) => [p.id, games[indices[i] ?? 0]?.id ?? '']))
        fc.pre(isFeasibleSeating(input, seating))
        const oracle = bruteForceStage1(input)
        expect(oracle.status).toBe('optimal')
        if (oracle.status !== 'optimal') return
        const best = oracle.plan.score.total
        const total = scoreSeating(input, seating).total
        expect(total).toBeGreaterThanOrEqual(best - 1e-9)
        if (Math.abs(total - best) < 1e-9) {
          const oracleSeating = new Map(oracle.plan.tables.flatMap((t) => t.playerIds.map((p) => [p, t.gameId])))
          expect(lexCompare(vectorOf(input, seating), vectorOf(input, oracleSeating))).toBeGreaterThanOrEqual(0)
        }
      }),
      { numRuns: 200 },
    )
  })

  it('finds the planted seating feasible, so every generated input has a plan', () => {
    fc.assert(
      fc.property(inputArb(ORACLE_SHAPE), (input) => {
        expect(bruteForceStage1(input).status).toBe('optimal')
      }),
      { numRuns: 60 },
    )
  })
})
