/**
 * The tests every pair of solvers must pass on inputs the hard rules may have no plan for: the
 * warning fixtures and the fast-check properties of the softened re-solve. Test-only: not exported
 * from the package.
 *
 * Both stages run through `solveTwoStage`. The oracle comparison runs the brute-force pair on the
 * same input and expects the same plan, Maybe seating and warnings.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { anyInputArb, reorderedArb, type AnyInputShape } from './arbitraries.ts'
import { bruteForceSolver, bruteForceStage2Solver } from './bruteForce.ts'
import { solveTwoStage } from './twoStage.ts'
import type { MaybePlan, OptimiserInput, Plan, Stage1Solver, Stage2Solver, Warning } from './types.ts'
import { warningFixtures } from './warningFixtures.ts'

export interface SoftenedContractOptions {
  shape: AnyInputShape
  numRuns: number
  /** Compare against the brute-force pair on inputs it can enumerate. */
  compareWithOracle: boolean
  timeoutMs?: number
}

/** Small enough for the brute-force pair to enumerate every seating, rules broken or not. */
export const SOFTENED_ORACLE_SHAPE: AnyInputShape = { maxYesPlayers: 6, maxGames: 4, maxMaybePlayers: 3 }

/**
 * The warnings a plan should carry, worked out from the rules one by one, independently of
 * `planWarnings`. Returned sorted as JSON strings, so the comparison ignores order.
 */
function brokenRules(input: OptimiserInput, plan: Plan, maybes: MaybePlan): string[] {
  const players = new Map(input.players.map((p) => [p.id, p]))
  const found: Warning[] = []
  for (const game of input.games) {
    const yesHere = plan.tables.find((t) => t.gameId === game.id)?.playerIds ?? []
    const maybesHere = maybes.tables.find((t) => t.gameId === game.id)?.playerIds ?? []
    const everyone = [...yesHere, ...maybesHere]
    if (everyone.length === 0) continue
    const confirmed = everyone.filter((id) => players.get(id)?.attendance === 'yes')
    if (confirmed.length < game.minPlayers) {
      found.push({ type: 'off-count', gameId: game.id, side: 'below-min', confirmed: confirmed.length, min: game.minPlayers })
    }
    if (everyone.length > game.maxPlayers) {
      found.push({ type: 'off-count', gameId: game.id, side: 'above-max', seated: everyone.length, max: game.maxPlayers })
    }
    const taught = confirmed.some((id) => players.get(id)?.ranking.some((r) => r.gameId === game.id && r.canTeach))
    if (!taught) found.push({ type: 'no-teacher', gameId: game.id })
    for (const id of everyone) {
      if (!players.get(id)?.ranking.some((r) => r.gameId === game.id)) {
        found.push({ type: 'unranked-seat', gameId: game.id, playerId: id })
      }
    }
  }
  for (const id of maybes.unseated) found.push({ type: 'maybe-unseated', playerId: id })
  return found.map((w) => JSON.stringify(w, Object.keys(w).sort())).sort()
}

const asSet = (warnings: Warning[]) => warnings.map((w) => JSON.stringify(w, Object.keys(w).sort())).sort()

export function softenedContract(
  name: string,
  stage1: Stage1Solver,
  stage2: Stage2Solver,
  options: SoftenedContractOptions,
): void {
  const arb = anyInputArb(options.shape)
  const params = { numRuns: options.numRuns }
  const suite = { timeout: options.timeoutMs }

  const solveBoth = async (input: OptimiserInput) => {
    const result = await solveTwoStage(input, stage1, stage2)
    // Every generated input has a game, so there is always a plan.
    expect(result.status).toBe('optimal')
    if (result.status !== 'optimal') throw new Error('unreachable')
    return result
  }

  describe(`${name}: warning fixtures`, suite, () => {
    for (const fixture of warningFixtures) {
      it(fixture.name, async () => {
        expect(await solveTwoStage(fixture.input, stage1, stage2)).toEqual(fixture.expected)
      })
    }
  })

  describe(`${name}: softened properties`, suite, () => {
    it('a plan is always returned, with every Yes player seated exactly once', async () => {
      await fc.assert(
        fc.asyncProperty(arb, async (input) => {
          const { plan, maybes } = await solveBoth(input)
          const seated = plan.tables.flatMap((t) => t.playerIds)
          const yes = input.players.filter((p) => p.attendance === 'yes').map((p) => p.id)
          expect([...seated].sort()).toEqual([...yes].sort())
          const listed = [...maybes.tables.flatMap((t) => t.playerIds), ...maybes.unseated]
          const maybeIds = input.players.filter((p) => p.attendance === 'maybe').map((p) => p.id)
          expect([...listed].sort()).toEqual([...maybeIds].sort())
        }),
        params,
      )
    })

    it('a warning exists exactly when the plan breaks the corresponding rule', async () => {
      await fc.assert(
        fc.asyncProperty(arb, async (input) => {
          const { plan, maybes, warnings } = await solveBoth(input)
          expect(asSet(warnings)).toEqual(brokenRules(input, plan, maybes))
        }),
        params,
      )
    })

    it('a Maybe never takes a seat a table does not have', async () => {
      await fc.assert(
        fc.asyncProperty(arb, async (input) => {
          const { plan, maybes } = await solveBoth(input)
          for (const table of maybes.tables) {
            const max = input.games.find((g) => g.id === table.gameId)?.maxPlayers ?? 0
            const yesCount = plan.tables.find((t) => t.gameId === table.gameId)?.playerIds.length ?? 0
            expect(yesCount + table.playerIds.length, `table ${table.gameId}`).toBeLessThanOrEqual(max)
          }
        }),
        params,
      )
    })

    it('deterministic: the same result whatever order the input lists things in', async () => {
      await fc.assert(
        fc.asyncProperty(
          arb.chain((input) => fc.tuple(fc.constant(input), reorderedArb(input))),
          async ([input, reordered]) => {
            const first = await solveBoth(input)
            expect(await solveBoth(reordered)).toEqual(first)
          },
        ),
        params,
      )
    })

    if (options.compareWithOracle) {
      it('the same plan, Maybe seating and warnings as brute force on small inputs', async () => {
        await fc.assert(
          fc.asyncProperty(anyInputArb(SOFTENED_ORACLE_SHAPE), async (input) => {
            const oracle = await solveTwoStage(input, bruteForceSolver, bruteForceStage2Solver)
            expect(await solveTwoStage(input, stage1, stage2)).toEqual(oracle)
          }),
          params,
        )
      })
    }
  })
}
