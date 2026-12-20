import type { Stage1Solver } from './types.ts'

/**
 * Stage 1 as an integer linear programme solved by HiGHS. Not built yet: every call rejects, so its
 * contract tests in highsSolver.test.ts fail, and are marked expected-fail until it is.
 */
export const highsSolver: Stage1Solver = {
  solve() {
    return Promise.reject(new Error('HiGHS stage 1 solver not implemented'))
  },
}
