import { describe, expect, it } from 'vitest'
import { bruteForceStage1, bruteForceStage2, isFeasibleSeating } from './bruteForce.ts'
import { game, maybe, yes } from './fixtures.ts'
import { createHighsSolver, createHighsStage2Solver, highsSolver, highsStage2Solver } from './highsSolver.ts'
import { scoreSeating } from './score.ts'
import { softenedContract, SOFTENED_ORACLE_SHAPE } from './softenedContract.ts'
import { expectSameResult, ORACLE_SHAPE, solverContract } from './solverContract.ts'
import { STAGE2_ORACLE_SHAPE, stage2Contract } from './stage2Contract.ts'

describe('HiGHS tie-break passes', () => {
  // Found by the oracle property. Two plans tie at 307: the oracle's, g1{p0,p6,p8} g2{p2,p3}
  // g0{p1,p4,p7} (ranks 6, deviation 2 at λ 0.5, 3 unranked seats: 6 + 1 + 300), and g1{p0,p8}
  // g2{p3,p7} g0{p1,p2,p4,p6} (ranks 7, deviation 0: 7 + 0 + 300). The first solve finds the second;
  // the one tie-break pass (8 players, 3 games) finds the first in presolve, but the solution read
  // back after a run started from a MIP start was the start itself, so the second was returned.
  it('returns the plan the pass found, not the start it began from', async () => {
    const input = {
      games: [game('g0', 1, 4, 3, 4), game('g2', 0, 2, 2, 3), game('g1', 0, 2, 2, 3)],
      players: [
        yes('p0', 'g1'),
        yes('p1', 'g1*', 'g0*'),
        yes('p2'),
        yes('p3', 'g2*', 'g1*'),
        yes('p4'),
        yes('p6', 'g1*', 'g0'),
        yes('p7'),
        yes('p8', 'g1*', 'g0', 'g2*'),
        maybe('p5'),
      ],
      weights: { deviation: 0.5, unranked: 100 },
    }
    expectSameResult(await highsSolver.solve(input), bruteForceStage1(input))
  })

  // Also found by the oracle property. Two plans tie at 25 (λ 3, M 10): the oracle's, g1{p1,p4,p6}
  // g2{p0,p2,p3,p5} (rank sum 9, deviation 2, 1 unranked seat: 9 + 6 + 10), and
  // g2{p0,p3,p5} g0{p1,p2,p4,p6} (rank sum 5, deviation 0, 2 unranked seats: 5 + 0 + 20). Games in
  // tie-break order are g1, g2, g0, so p1 at g1 comes first. With presolve, HiGHS called p1's pass
  // optimal at position g0 although the oracle's plan, at g1, meets every row.
  it('finds the earliest position a pass allows, which presolve missed', async () => {
    const input = {
      games: [game('g2', 0, 3, 2, 4), game('g1', 0, 4, 3, 4), game('g0', 1, 4, 3, 4)],
      players: [
        yes('p0', 'g2'),
        yes('p1', 'g0', 'g2', 'g1*'),
        yes('p2', 'g0*', 'g2'),
        yes('p3', 'g2*'),
        yes('p4'),
        yes('p5', 'g2'),
        yes('p6', 'g1*'),
      ],
      weights: { deviation: 3, unranked: 10 },
    }
    expectSameResult(await highsSolver.solve(input), bruteForceStage1(input))
  })
})

describe('HiGHS stage 1 optimum', () => {
  // Found by the oracle property (λ 3, M 10; every game 2 to 3 players). Six players at games of at
  // most 3 means two tables of 3 or three of 2. The best is g0{p1,p3,p5} g1{p0,p2,p4}: ranks
  // 1 + 1 + 1 + 1 + 1 = 5, deviation |3 - 2| + |3 - 3| = 1, p5's unranked seat: 5 + 3 + 10 = 18.
  // p1 and p3 teach g0, p0 teaches g1. Moving p5 to g1 sends p2 or p4 to g0 at rank 2 (19); three
  // tables of 2 need p1 at g2, and the best of those, g2{p1,p5} g1{p0,p2} g0{p3,p4}, is 7 + 6 + 10 =
  // 23. HiGHS once returned the 19.
  it('finds the best plan of six players at two tables of three', async () => {
    const input = {
      games: [game('g1', 0, 3, 2, 3), game('g0', 0, 2, 2, 3), game('g2', 0, 3, 2, 3)],
      players: [
        yes('p0', 'g1*', 'g2'),
        yes('p2', 'g1', 'g0'),
        yes('p4', 'g1', 'g0*'),
        yes('p3', 'g0*', 'g1*'),
        yes('p1', 'g0*', 'g2*'),
        yes('p5'),
      ],
      weights: { deviation: 3, unranked: 10 },
    }
    const best = new Map([
      ['p1', 'g0'], ['p3', 'g0'], ['p5', 'g0'],
      ['p0', 'g1'], ['p2', 'g1'], ['p4', 'g1'],
    ])
    expect(isFeasibleSeating(input, best)).toBe(true)
    const expected = {
      status: 'optimal',
      plan: {
        tables: [
          { gameId: 'g0', playerIds: ['p1', 'p3', 'p5'] },
          { gameId: 'g1', playerIds: ['p0', 'p2', 'p4'] },
        ],
        score: { rankSum: 5, deviation: 1, unrankedSeats: 1, total: 18 },
      },
    }
    expect(scoreSeating(input, best)).toEqual(expected.plan.score)
    expect(bruteForceStage1(input)).toEqual(expected)
    expect(await highsSolver.solve(input)).toEqual(expected)
  })
})

describe('HiGHS stage 2 over a table already above its maximum', () => {
  // A softened stage 1 can leave a table over its maximum: it has no room, never negative room
  // (a negative row bound would make the model infeasible), and the Maybe goes to y.
  it('seats the Maybe at the table with room, as the oracle does', async () => {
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
    expect(await highsStage2Solver.solve(input, stage1)).toEqual(bruteForceStage2(input, stage1))
  })
})

/**
 * Per-test timeout for the property suites below, sized from measurements on a 16-core machine.
 * A property's time is its number of solves: a stage 1 solve of a generated input takes 21 ms on
 * average and at most 190 ms (300 inputs of up to 16 Yes players), so no few inputs dominate.
 * The slowest properties solve three times per input ("deterministic": the input twice and once
 * reordered, 100 inputs), 5 to 8 s on an idle machine. With this file in its own vitest process
 * beside 32 busy-loop processes, the slowest took 29 to 42 s over four runs (41.8 s worst).
 * 150 s keeps at least 3x headroom over that, and still stops a hung solve.
 */
const PROPERTY_TIMEOUT_MS = 150_000

// The solver as shipped. Its properties run 100 inputs of up to 16 Yes players through HiGHS.
solverContract('HiGHS', highsSolver, {
  shape: { maxYesPlayers: 16, maxDecoyGames: 4, maxMaybePlayers: 3 },
  numRuns: 100,
  compareWithOracle: true,
  expectFail: false,
  timeoutMs: PROPERTY_TIMEOUT_MS,
})

// The tie-break fixes several players per pass, so on small inputs one pass often covers everyone.
// Capped at two players a pass, the passes cross many block boundaries, and the oracle comparison
// checks the plan is still the tie-break one.
solverContract('HiGHS, two players per tie-break pass', createHighsSolver({ maxPlayersPerPass: 2 }), {
  shape: ORACLE_SHAPE,
  numRuns: 50,
  compareWithOracle: true,
  expectFail: false,
  timeoutMs: PROPERTY_TIMEOUT_MS,
})

// Stage 2 as shipped, over HiGHS stage 1 plans, on inputs of up to 8 Maybes, and checked against the
// stage 2 oracle on inputs it can enumerate.
stage2Contract('HiGHS', highsSolver, highsStage2Solver, {
  shape: { maxYesPlayers: 16, maxDecoyGames: 4, maxMaybePlayers: 8 },
  numRuns: 100,
  compareWithOracle: true,
  timeoutMs: PROPERTY_TIMEOUT_MS,
})

// The softened re-solve as shipped, on inputs the hard rules often have no plan for, and checked
// against the brute-force pair on inputs it can enumerate.
softenedContract('HiGHS', highsSolver, highsStage2Solver, {
  shape: { maxYesPlayers: 12, maxGames: 5, maxMaybePlayers: 4 },
  numRuns: 100,
  compareWithOracle: true,
  timeoutMs: PROPERTY_TIMEOUT_MS,
})

// Capped at two players a pass, so the softened model's passes cross block boundaries too.
softenedContract('HiGHS, two players per tie-break pass', createHighsSolver({ maxPlayersPerPass: 2 }), highsStage2Solver, {
  shape: SOFTENED_ORACLE_SHAPE,
  numRuns: 50,
  compareWithOracle: true,
  timeoutMs: PROPERTY_TIMEOUT_MS,
})

// Capped at two Maybes a tie-break pass, so the passes cross block boundaries on small inputs.
stage2Contract('HiGHS, two Maybes per tie-break pass', highsSolver, createHighsStage2Solver({ maxPlayersPerPass: 2 }), {
  shape: STAGE2_ORACLE_SHAPE,
  numRuns: 50,
  compareWithOracle: true,
  timeoutMs: PROPERTY_TIMEOUT_MS,
})
