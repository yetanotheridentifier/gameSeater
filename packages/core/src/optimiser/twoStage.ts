import type { OptimiserInput, Stage1Solver, Stage2Solver, TwoStageResult } from './types.ts'
import { planWarnings } from './warnings.ts'

/**
 * Runs stage 1, then stage 2 over its plan, and lists the warnings for the two together. Stage 1 sees
 * the whole input and leaves the Maybes out itself, so stage 1's plan is the same with or without
 * them.
 */
export async function solveTwoStage(
  input: OptimiserInput,
  stage1: Stage1Solver,
  stage2: Stage2Solver,
): Promise<TwoStageResult> {
  const result = await stage1.solve(input)
  if (result.status !== 'optimal') return result
  const maybes = await stage2.solve(input, result.plan)
  return { status: 'optimal', plan: result.plan, maybes, warnings: planWarnings(input, result.plan, maybes) }
}
