/**
 * The tests every stage 1 solver must pass: the hand-built fixtures and the fast-check properties.
 * Test-only: not exported from the package.
 *
 * The brute-force oracle runs them as ordinary tests, which shows the fixtures and properties are
 * sound. The HiGHS solver runs the same test bodies; while it is a stub they are marked expected-fail.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { inputArb, reorderedArb, type InputShape } from './arbitraries.ts'
import { bruteForceStage1 } from './bruteForce.ts'
import { fixtures } from './fixtures.ts'
import { scoreSeating } from './score.ts'
import type { OptimiserInput, Plan, Stage1Result, Stage1Solver } from './types.ts'

export interface ContractOptions {
  /** Largest inputs to generate for the properties. */
  shape: InputShape
  numRuns: number
  /** Compare against the brute-force oracle on inputs of 8 or fewer Yes players. */
  compareWithOracle: boolean
  /** Mark every test expected-fail, for a solver that is not built yet. */
  expectFail: boolean
  /** Per-test timeout in milliseconds, for a solver whose properties take longer than the default. */
  timeoutMs?: number
}

const TOLERANCE = 1e-6

/** Inputs small enough for the brute-force oracle to enumerate quickly. */
export const ORACLE_SHAPE: InputShape = { maxYesPlayers: 8, maxDecoyGames: 2, maxMaybePlayers: 2 }

/** Exact on seating and score terms; the total within a float tolerance. */
export function expectSameResult(actual: Stage1Result, expected: Stage1Result): void {
  expect(actual.status).toBe(expected.status)
  if (actual.status !== 'optimal' || expected.status !== 'optimal') return
  const { total, ...terms } = actual.plan.score
  const { total: expectedTotal, ...expectedTerms } = expected.plan.score
  expect(actual.plan.tables).toEqual(expected.plan.tables)
  expect(terms).toEqual(expectedTerms)
  expect(total).toBeCloseTo(expectedTotal, 6)
}

async function solveOptimal(solver: Stage1Solver, input: OptimiserInput): Promise<Plan> {
  const result = await solver.solve(input)
  // Generated inputs are feasible by construction.
  expect(result.status).toBe('optimal')
  if (result.status !== 'optimal') throw new Error('unreachable')
  return result.plan
}

function seatingOf(plan: Plan): Map<string, string> {
  return new Map(plan.tables.flatMap((t) => t.playerIds.map((p) => [p, t.gameId] as const)))
}

export function solverContract(name: string, solver: Stage1Solver, options: ContractOptions): void {
  const test = options.expectFail ? it.fails : it
  const arb = inputArb(options.shape)
  const params = { numRuns: options.numRuns }
  const property = (check: (input: OptimiserInput) => Promise<void>) =>
    fc.assert(fc.asyncProperty(arb, check), params)

  const suite = { timeout: options.timeoutMs }

  describe(`${name}: fixtures`, suite, () => {
    for (const fixture of fixtures) {
      test(fixture.name, async () => {
        expectSameResult(await solver.solve(fixture.input), fixture.expected)
      })
    }
  })

  describe(`${name}: properties`, suite, () => {
    test('every Yes player is seated exactly once, and no Maybe in stage 1', async () => {
      await property(async (input) => {
        const seated = (await solveOptimal(solver, input)).tables.flatMap((t) => t.playerIds)
        const yes = input.players.filter((p) => p.attendance === 'yes').map((p) => p.id)
        expect([...seated].sort()).toEqual([...yes].sort())
      })
    })

    test('the plan and score are unchanged by adding Maybes', async () => {
      await property(async (input) => {
        const yesOnly = { ...input, players: input.players.filter((p) => p.attendance === 'yes') }
        expectSameResult(await solver.solve(input), await solver.solve(yesOnly))
      })
    })

    test('every running table has a Yes player who ranked its game and can teach it', async () => {
      await property(async (input) => {
        const players = new Map(input.players.map((p) => [p.id, p]))
        for (const table of (await solveOptimal(solver, input)).tables) {
          const teachers = table.playerIds.filter((id) => {
            const p = players.get(id)
            return p?.attendance === 'yes' && p.ranking.some((r) => r.gameId === table.gameId && r.canTeach)
          })
          expect(teachers.length, `table ${table.gameId}`).toBeGreaterThan(0)
        }
      })
    })

    test('every running table meets its minimum with Yes players alone', async () => {
      await property(async (input) => {
        const yes = new Set(input.players.filter((p) => p.attendance === 'yes').map((p) => p.id))
        for (const table of (await solveOptimal(solver, input)).tables) {
          const min = input.games.find((g) => g.id === table.gameId)?.minPlayers ?? Infinity
          expect(table.playerIds.filter((id) => yes.has(id)).length).toBeGreaterThanOrEqual(min)
        }
      })
    })

    test('no table is over its maximum', async () => {
      await property(async (input) => {
        for (const table of (await solveOptimal(solver, input)).tables) {
          const max = input.games.find((g) => g.id === table.gameId)?.maxPlayers ?? -Infinity
          expect(table.playerIds.length).toBeLessThanOrEqual(max)
        }
      })
    })

    test('the reported score is the objective of the plan', async () => {
      await property(async (input) => {
        const plan = await solveOptimal(solver, input)
        const recomputed = scoreSeating(input, seatingOf(plan))
        expect(plan.score.total).toBeCloseTo(recomputed.total, 6)
        expect({ ...plan.score, total: 0 }).toEqual({ ...recomputed, total: 0 })
      })
    })

    test('deterministic: the same plan whatever order the input lists things in', async () => {
      await fc.assert(
        fc.asyncProperty(
          arb.chain((input) => fc.tuple(fc.constant(input), reorderedArb(input))),
          async ([input, reordered]) => {
            const first = await solver.solve(input)
            expectSameResult(await solver.solve(input), first)
            expectSameResult(await solver.solve(reordered), first)
          },
        ),
        params,
      )
    })

    if (options.compareWithOracle) {
      test('never worse than brute force on 8 or fewer Yes players, and the same plan', async () => {
        await fc.assert(
          fc.asyncProperty(inputArb(ORACLE_SHAPE), async (input) => {
            const oracle = bruteForceStage1(input)
            const result = await solver.solve(input)
            if (result.status === 'optimal' && oracle.status === 'optimal') {
              expect(result.plan.score.total).toBeLessThanOrEqual(oracle.plan.score.total + TOLERANCE)
            }
            // The oracle is exact, so "never worse" means equal; equal plans pin the tie-break.
            expectSameResult(result, oracle)
          }),
          params,
        )
      })
    }
  })
}
