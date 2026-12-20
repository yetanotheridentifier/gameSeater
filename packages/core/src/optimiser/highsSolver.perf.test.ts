import { describe, expect, it } from 'vitest'
import { BENCHMARK_GAMES, BENCHMARK_MAYBES, BENCHMARK_PLAYERS, benchmarkInput } from './benchmarkInput.ts'
import { highsSolver, highsStage2Solver } from './highsSolver.ts'

/**
 * The spec's performance target is 30 players and 15 games solved in under 2 s on a mid-range phone.
 * This measures the same solve in Node, as a proxy and a regression guard: a solve over 2 s here
 * would be far over on a phone. Stage 2 seats 8 Maybes over each stage 1 plan, and the limit holds
 * for both stages together. The times are recorded as a test annotation, which the verbose reporter
 * prints and CI shows as a notice on the run.
 */
const SEEDS = [1, 2, 3, 4, 5]
const LIMIT_MS = 2000

const SIZE = `${BENCHMARK_PLAYERS} players x ${BENCHMARK_GAMES} games, then ${BENCHMARK_MAYBES} Maybes`

describe(`HiGHS: ${SIZE}`, () => {
  it(`solves both stages of each input in under ${LIMIT_MS} ms`, { timeout: 60_000 }, async ({ annotate }) => {
    // The first solve loads and compiles the WASM module; time that apart from the solves.
    const loadStart = Date.now()
    await highsSolver.solve(benchmarkInput(0))
    const loadMs = Date.now() - loadStart

    const times: { stage1: number; stage2: number }[] = []
    for (const seed of SEEDS) {
      const input = benchmarkInput(seed)
      const start = Date.now()
      const result = await highsSolver.solve(input)
      const stage1Done = Date.now()
      expect(result.status, `seed ${seed}`).toBe('optimal')
      if (result.status !== 'optimal') return
      const maybes = await highsStage2Solver.solve(input, result.plan)
      times.push({ stage1: stage1Done - start, stage2: Date.now() - stage1Done })
      // The benchmark is only worth timing if stage 2 has real choices to make.
      expect(maybes.tables.length, `seed ${seed} seats Maybes`).toBeGreaterThan(0)
    }
    const perSeed = SEEDS.map((seed, i) => `seed ${seed} stage 1 ${times[i]?.stage1} ms, stage 2 ${times[i]?.stage2} ms`)
    await annotate(`benchmark: first load and stage 1 solve ${loadMs} ms; ${perSeed.join('; ')}`)
    for (const [i, { stage1, stage2 }] of times.entries()) {
      expect(stage1 + stage2, `seed ${SEEDS[i]}`).toBeLessThan(LIMIT_MS)
    }
  })
})
