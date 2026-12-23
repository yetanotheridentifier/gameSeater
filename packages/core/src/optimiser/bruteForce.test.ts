import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { anyInputArb, inputArb } from './arbitraries.ts'
import {
  bruteForceSolver,
  bruteForceStage1,
  bruteForceStage2,
  bruteForceStage2Solver,
  isFeasibleSeating,
  MAX_BRUTE_FORCE_MAYBES,
  MAX_BRUTE_FORCE_PLAYERS,
} from './bruteForce.ts'
import { scoreSeating, sortedGames, sortedMaybePlayers, sortedYesPlayers, tablesOf } from './score.ts'
import { softenedContract, SOFTENED_ORACLE_SHAPE } from './softenedContract.ts'
import { expectSameResult, ORACLE_SHAPE, solverContract } from './solverContract.ts'
import { STAGE2_ORACLE_SHAPE, stage2Contract } from './stage2Contract.ts'
import { game, maybe, yes } from './fixtures.ts'
import { stage2Fixtures } from './stage2Fixtures.ts'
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

  it('with no plan under the hard rules, no seating breaks them less, and none as good comes earlier', () => {
    const withSeating = anyInputArb(SOFTENED_ORACLE_SHAPE).chain((input) => {
      const yesCount = input.players.filter((p) => p.attendance === 'yes').length
      const gameIndex = fc.nat({ max: input.games.length - 1 })
      return fc.tuple(fc.constant(input), fc.array(gameIndex, { minLength: yesCount, maxLength: yesCount }))
    })
    // Seats outside a table's range, tables without a Yes teacher, then the objective: worked out
    // here from the rules, not with the solvers' own helpers.
    const key = (input: OptimiserInput, seating: Map<string, string>): [number, number, number] => {
      let offSeats = 0
      let untaught = 0
      for (const game of input.games) {
        const seated = sortedYesPlayers(input).filter((p) => seating.get(p.id) === game.id)
        if (seated.length === 0) continue
        offSeats += Math.max(0, game.minPlayers - seated.length) + Math.max(0, seated.length - game.maxPlayers)
        if (!seated.some((p) => p.ranking.some((r) => r.gameId === game.id && r.canTeach))) untaught += 1
      }
      return [offSeats, untaught, scoreSeating(input, seating).total]
    }
    let checked = 0
    fc.assert(
      fc.property(withSeating, ([input, indices]) => {
        const games = sortedGames(input)
        const seating = new Map(sortedYesPlayers(input).map((p, i) => [p.id, games[indices[i] ?? 0]?.id ?? '']))
        const oracle = bruteForceStage1(input)
        if (oracle.status !== 'optimal') throw new Error('every generated input has a game')
        const oracleSeating = new Map(oracle.plan.tables.flatMap((t) => t.playerIds.map((p) => [p, t.gameId])))
        const best = key(input, oracleSeating)
        // Only inputs the hard rules have no plan for: the softened branch.
        fc.pre(best[0] + best[1] > 0)
        checked += 1
        const mine = key(input, seating)
        const order = mine[0] - best[0] || mine[1] - best[1] || (Math.abs(mine[2] - best[2]) < 1e-9 ? 0 : mine[2] - best[2])
        expect(order).toBeGreaterThanOrEqual(0)
        if (order === 0) {
          expect(lexCompare(vectorOf(input, seating), vectorOf(input, oracleSeating))).toBeGreaterThanOrEqual(0)
        }
      }),
      { numRuns: 300 },
    )
    expect(checked).toBeGreaterThan(50)
  })

  it('gives the first best seating of a plain enumeration of every seating, with no shortcuts', () => {
    // Every seating of up to 6 Yes players, in tie-break order, without the oracle's shortcuts: the
    // first feasible one with the lowest total. Inputs with no feasible seating are the softened
    // oracle's, tested above.
    const firstBest = (input: OptimiserInput) => {
      const games = sortedGames(input)
      const players = sortedYesPlayers(input)
      let best: { total: number; seating: Map<string, string> } | undefined
      const indices = players.map(() => 0)
      for (let n = 0; n < games.length ** players.length; n++) {
        let rest = n
        for (let i = players.length - 1; i >= 0; i--) {
          indices[i] = rest % games.length
          rest = Math.floor(rest / games.length)
        }
        const seating = new Map(players.map((p, i) => [p.id, games[indices[i] ?? 0]?.id ?? '']))
        if (!isFeasibleSeating(input, seating)) continue
        const total = scoreSeating(input, seating).total
        if (!best || total < best.total - 1e-9) best = { total, seating }
      }
      return best
    }
    const inputs = fc.oneof(
      inputArb({ maxYesPlayers: 6, maxDecoyGames: 2, maxMaybePlayers: 0 }),
      anyInputArb({ maxYesPlayers: 6, maxGames: 4, maxMaybePlayers: 0 }),
    )
    fc.assert(
      fc.property(inputs, (input) => {
        const expected = firstBest(input)
        fc.pre(expected !== undefined)
        if (!expected) return
        const oracle = bruteForceStage1(input)
        if (oracle.status !== 'optimal') throw new Error('every generated input has a game')
        expect(oracle.plan.tables).toEqual(tablesOf(input, expected.seating))
        expect(oracle.plan.score).toEqual(scoreSeating(input, expected.seating))
      }),
      { numRuns: 100 },
    )
  })

  it('generates inputs both with and without a plan under the hard rules', () => {
    const samples = fc.sample(anyInputArb(SOFTENED_ORACLE_SHAPE), { numRuns: 200, seed: 1 })
    const softened = samples.filter((input) => {
      const result = bruteForceStage1(input)
      if (result.status !== 'optimal') return false
      const seating = new Map(result.plan.tables.flatMap((t) => t.playerIds.map((p) => [p, t.gameId])))
      return !isFeasibleSeating(input, seating)
    }).length
    expect(softened).toBeGreaterThan(40)
    expect(samples.length - softened).toBeGreaterThan(40)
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

stage2Contract('brute force', bruteForceSolver, bruteForceStage2Solver, {
  shape: STAGE2_ORACLE_SHAPE,
  numRuns: 60,
  compareWithOracle: false,
})

softenedContract('brute force', bruteForceSolver, bruteForceStage2Solver, {
  shape: SOFTENED_ORACLE_SHAPE,
  numRuns: 60,
  compareWithOracle: false,
})

describe('stage 2 over a table already above its maximum', () => {
  // A softened stage 1 can leave a table over its maximum. It has no room (not negative room), and
  // the Maybe goes to the other table they ranked.
  const input = {
    games: [game('x', 0, 2, 2, 2), game('y', 1, 2, 2, 3)],
    players: [yes('a', 'x*'), yes('b', 'x'), yes('c', 'x'), yes('d', 'y*'), yes('e', 'y'), maybe('m', 'x', 'y')],
  }
  const stage1 = {
    tables: [
      { gameId: 'x', playerIds: ['a', 'b', 'c'] },
      { gameId: 'y', playerIds: ['d', 'e'] },
    ],
    score: { rankSum: 5, deviation: 1, unrankedSeats: 0, total: 6.5 },
  }
  it('seats the Maybe at the table with room', () => {
    expect(bruteForceStage2(input, stage1)).toEqual({ tables: [{ gameId: 'y', playerIds: ['m'] }], unseated: [], rankSum: 2 })
  })
})

describe('brute force stage 2 oracle', () => {
  it(`refuses more than ${MAX_BRUTE_FORCE_MAYBES} Maybes`, () => {
    const players = Array.from({ length: MAX_BRUTE_FORCE_MAYBES + 1 }, (_, i) => ({
      id: `m${i}`,
      attendance: 'maybe' as const,
      ranking: [],
    }))
    const empty = { tables: [], score: { rankSum: 0, deviation: 0, unrankedSeats: 0, total: 0 } }
    expect(() => bruteForceStage2({ players, games: [] }, empty)).toThrow(/at most 6 Maybes/)
  })

  it('every stage 2 fixture’s stage 1 plan is the stage 1 optimum', () => {
    for (const fixture of stage2Fixtures) {
      expectSameResult(bruteForceStage1(fixture.input), { status: 'optimal', plan: fixture.stage1 })
    }
  })

  it('no valid Maybe seating seats more or ranks better, and none as good comes earlier', () => {
    // A candidate seating: each Maybe, in id order, at a game position or unseated (position G).
    const withSeating = inputArb(STAGE2_ORACLE_SHAPE).chain((input) => {
      const maybeCount = input.players.filter((p) => p.attendance === 'maybe').length
      const position = fc.nat({ max: input.games.length })
      return fc.tuple(fc.constant(input), fc.array(position, { minLength: maybeCount, maxLength: maybeCount }))
    })
    fc.assert(
      fc.property(withSeating, ([input, positions]) => {
        const first = bruteForceStage1(input)
        if (first.status !== 'optimal') throw new Error('generated inputs are feasible')
        const games = sortedGames(input)
        const maybes = sortedMaybePlayers(input)
        const room = new Map(
          first.plan.tables.map((t) => {
            const max = games.find((g) => g.id === t.gameId)?.maxPlayers ?? 0
            return [t.gameId, max - t.playerIds.length]
          }),
        )
        // A choice the Maybe did not rank, or at a table with no room, becomes "unseated", so every
        // candidate is a valid seating.
        let seated = 0
        let rankSum = 0
        const effective = maybes.map((maybe, i) => {
          const game = games[positions[i] ?? games.length]
          const rank = game && maybe.ranking.find((r) => r.gameId === game.id)?.rank
          const left = game ? (room.get(game.id) ?? 0) : 0
          if (!game || rank === undefined || left === 0) return games.length
          room.set(game.id, left - 1)
          seated += 1
          rankSum += rank
          return positions[i] ?? games.length
        })
        const oracle = bruteForceStage2(input, first.plan)
        const oracleSeated = oracle.tables.reduce((n, t) => n + t.playerIds.length, 0)
        expect(seated).toBeLessThanOrEqual(oracleSeated)
        if (seated < oracleSeated) return
        expect(rankSum).toBeGreaterThanOrEqual(oracle.rankSum)
        if (rankSum > oracle.rankSum) return
        const gameIndex = new Map(games.map((g, i) => [g.id, i]))
        const oraclePositions = maybes.map((m) => {
          const table = oracle.tables.find((t) => t.playerIds.includes(m.id))
          return table ? (gameIndex.get(table.gameId) ?? 0) : games.length
        })
        expect(lexCompare(effective, oraclePositions)).toBeGreaterThanOrEqual(0)
      }),
      { numRuns: 300 },
    )
  })
})
