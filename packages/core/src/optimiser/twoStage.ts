import type { OptimiserInput, Stage1Solver, Stage2Solver, TwoStageResult } from './types.ts'

/**
 * Runs stage 1, then stage 2 over its plan. Stage 1 sees the whole input and leaves the Maybes out
 * itself, so stage 1's plan is the same with or without them.
 */
export async function solveTwoStage(
  input: OptimiserInput,
  stage1: Stage1Solver,
  stage2: Stage2Solver,
): Promise<TwoStageResult> {
  const result = await stage1.solve(input)
  if (result.status !== 'optimal') return result
  return { status: 'optimal', plan: result.plan, maybes: await stage2.solve(input, result.plan) }
}
