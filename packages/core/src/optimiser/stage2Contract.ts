/**
 * The tests every stage 2 solver must pass: the hand-built stage 2 fixtures and the fast-check
 * properties. Test-only: not exported from the package.
 *
 * Properties run both stages through `solveTwoStage`, with the stage 1 solver given; the oracle
 * comparison gives the oracle's stage 1 plan to both stage 2 solvers.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { inputArb, reorderedArb, type InputShape } from './arbitraries.ts'
import { bruteForceStage1, bruteForceStage2 } from './bruteForce.ts'
import { expectSameResult } from './solverContract.ts'
import { stage2Fixtures } from './stage2Fixtures.ts'
import { solveTwoStage } from './twoStage.ts'
import type { MaybePlan, OptimiserInput, Plan, Stage1Solver, Stage2Solver } from './types.ts'

export interface Stage2ContractOptions {
  shape: InputShape
  numRuns: number
  /** Compare against the brute-force oracle on inputs it can enumerate. */
  compareWithOracle: boolean
  timeoutMs?: number
}

/** Inputs small enough for both oracles: 8 Yes players for stage 1, 6 Maybes for stage 2. */
export const STAGE2_ORACLE_SHAPE: InputShape = { maxYesPlayers: 8, maxDecoyGames: 2, maxMaybePlayers: 6 }

const maybeIdsOf = (input: OptimiserInput) =>
  input.players.filter((p) => p.attendance === 'maybe').map((p) => p.id)

export function stage2Contract(
  name: string,
  stage1: Stage1Solver,
  stage2: Stage2Solver,
  options: Stage2ContractOptions,
): void {
  const arb = inputArb(options.shape)
  const params = { numRuns: options.numRuns }
  const suite = { timeout: options.timeoutMs }

  /** Both stages on a generated input, which is feasible by construction. */
  const solveBoth = async (input: OptimiserInput): Promise<{ plan: Plan; maybes: MaybePlan }> => {
    const result = await solveTwoStage(input, stage1, stage2)
    expect(result.status).toBe('optimal')
    if (result.status !== 'optimal') throw new Error('unreachable')
    return result
  }
  const property = (
    check: (input: OptimiserInput, solved: { plan: Plan; maybes: MaybePlan }) => void | Promise<void>,
  ) =>
    fc.assert(
      fc.asyncProperty(arb, async (input) => check(input, await solveBoth(input))),
      params,
    )

  describe(`${name}: stage 2 fixtures`, suite, () => {
    for (const fixture of stage2Fixtures) {
      it(fixture.name, async () => {
        expect(await stage2.solve(fixture.input, fixture.stage1)).toEqual(fixture.expected)
      })
    }
  })

  describe(`${name}: stage 2 properties`, suite, () => {
    it('stage 1 plan and score are what stage 1 gives with the Maybes left out', async () => {
      await property(async (input) => {
        const result = await solveTwoStage(input, stage1, stage2)
        const yesOnly = { ...input, players: input.players.filter((p) => p.attendance === 'yes') }
        expectSameResult(result, await stage1.solve(yesOnly))
      })
    })

    it('every Maybe is seated once or listed as unseated, and no Yes player appears', async () => {
      await property((input, { maybes }) => {
        const listed = [...maybes.tables.flatMap((t) => t.playerIds), ...maybes.unseated]
        expect([...listed].sort()).toEqual(maybeIdsOf(input).sort())
      })
    })

    it('a Maybe sits only at a running game they ranked', async () => {
      await property((input, { plan, maybes }) => {
        const running = new Set(plan.tables.map((t) => t.gameId))
        const players = new Map(input.players.map((p) => [p.id, p]))
        for (const table of maybes.tables) {
          expect(running.has(table.gameId), `game ${table.gameId} runs`).toBe(true)
          for (const id of table.playerIds) {
            expect(players.get(id)?.ranking.some((r) => r.gameId === table.gameId), `${id} ranked it`).toBe(true)
          }
        }
      })
    })

    it('no table is over its maximum, counting Yes and Maybe players', async () => {
      await property((input, { plan, maybes }) => {
        for (const game of input.games) {
          const yesCount = plan.tables.find((t) => t.gameId === game.id)?.playerIds.length ?? 0
          const maybeCount = maybes.tables.find((t) => t.gameId === game.id)?.playerIds.length ?? 0
          expect(yesCount + maybeCount, `table ${game.id}`).toBeLessThanOrEqual(game.maxPlayers)
        }
      })
    })

    it('an unseated Maybe has no valid seat: every running game they ranked is full', async () => {
      await property((input, { plan, maybes }) => {
        const seated = (gameId: string) =>
          [plan, maybes].reduce((n, p) => n + (p.tables.find((t) => t.gameId === gameId)?.playerIds.length ?? 0), 0)
        const running = new Set(plan.tables.map((t) => t.gameId))
        for (const id of maybes.unseated) {
          const player = input.players.find((p) => p.id === id)
          for (const { gameId } of player?.ranking ?? []) {
            const game = input.games.find((g) => g.id === gameId)
            if (!game || !running.has(gameId)) continue
            expect(seated(gameId), `${id} could sit at ${gameId}`).toBe(game.maxPlayers)
          }
        }
      })
    })

    it('the reported rank sum is the Maybes’ ranks at their seats', async () => {
      await property((input, { maybes }) => {
        const players = new Map(input.players.map((p) => [p.id, p]))
        const rankAt = (id: string, gameId: string) =>
          players.get(id)?.ranking.find((r) => r.gameId === gameId)?.rank ?? NaN
        const recomputed = maybes.tables
          .flatMap((t) => t.playerIds.map((id) => rankAt(id, t.gameId)))
          .reduce((a, b) => a + b, 0)
        expect(maybes.rankSum).toBe(recomputed)
      })
    })

    it('deterministic: the same seating whatever order the input lists things in', async () => {
      await fc.assert(
        fc.asyncProperty(
          arb.chain((input) => fc.tuple(fc.constant(input), reorderedArb(input))),
          async ([input, reordered]) => {
            const first = await solveBoth(input)
            expect((await solveBoth(input)).maybes).toEqual(first.maybes)
            expect((await solveBoth(reordered)).maybes).toEqual(first.maybes)
          },
        ),
        params,
      )
    })

    if (options.compareWithOracle) {
      it('never worse than brute force on small inputs, and the same seating', async () => {
        await fc.assert(
          fc.asyncProperty(inputArb(STAGE2_ORACLE_SHAPE), async (input) => {
            const first = bruteForceStage1(input)
            if (first.status !== 'optimal') throw new Error('generated inputs are feasible')
            const oracle = bruteForceStage2(input, first.plan)
            const result = await stage2.solve(input, first.plan)
            const seatedCount = (m: MaybePlan) => m.tables.reduce((n, t) => n + t.playerIds.length, 0)
            expect(seatedCount(result)).toBeGreaterThanOrEqual(seatedCount(oracle))
            if (seatedCount(result) === seatedCount(oracle)) expect(result.rankSum).toBeLessThanOrEqual(oracle.rankSum)
            // The oracle is exact, so "never worse" means equal; equal seatings pin the tie-break.
            expect(result).toEqual(oracle)
          }),
          params,
        )
      })
    }
  })
}
