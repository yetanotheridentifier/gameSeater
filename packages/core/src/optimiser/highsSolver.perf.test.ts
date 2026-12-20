import { describe, expect, it } from 'vitest'
import { BENCHMARK_GAMES, BENCHMARK_PLAYERS, benchmarkInput } from './benchmarkInput.ts'
import { highsSolver } from './highsSolver.ts'

/**
 * The spec's performance target is 30 players and 15 games solved in under 2 s on a mid-range phone.
 * This measures the same solve in Node, as a proxy and a regression guard: a solve over 2 s here
 * would be far over on a phone. The times are recorded as a test annotation, which the verbose
 * reporter prints and CI shows as a notice on the run.
 */
const SEEDS = [1, 2, 3, 4, 5]
const LIMIT_MS = 2000

describe(`HiGHS stage 1: ${BENCHMARK_PLAYERS} players x ${BENCHMARK_GAMES} games`, () => {
  it(`solves each benchmark input in under ${LIMIT_MS} ms`, { timeout: 60_000 }, async ({ annotate }) => {
    // The first solve loads and compiles the WASM module; time that apart from the solves.
    const loadStart = Date.now()
    await highsSolver.solve(benchmarkInput(0))
    const loadMs = Date.now() - loadStart

    const times: number[] = []
    for (const seed of SEEDS) {
      const input = benchmarkInput(seed)
      const start = Date.now()
      const result = await highsSolver.solve(input)
      times.push(Date.now() - start)
      expect(result.status, `seed ${seed}`).toBe('optimal')
    }
    await annotate(
      `stage 1 benchmark: first load and solve ${loadMs} ms; ` +
        SEEDS.map((seed, i) => `seed ${seed} ${times[i]} ms`).join(', '),
    )
    for (const [i, ms] of times.entries()) expect(ms, `seed ${SEEDS[i]}`).toBeLessThan(LIMIT_MS)
  })
})
