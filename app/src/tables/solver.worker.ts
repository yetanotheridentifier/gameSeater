/**
 * The optimiser's Web Worker: solves both stages off the main thread. HiGHS is loaded by the first
 * solve (its entry loads nothing on import) and kept for later ones, so the first solve's time
 * includes fetching and compiling the WebAssembly.
 *
 * The page validates the input with the core schema before posting it.
 */
import { solveTwoStage, type OptimiserInput } from '@gameseater/core'
import type { SolveReply, WorkerReply } from './solveClient.ts'

// The app compiles against the DOM library, not the worker one (the two conflict), so the worker
// scope is described by the two members used here.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<OptimiserInput>) => void) | null
  postMessage(message: WorkerReply): void
}

scope.onmessage = async (event) => {
  const start = performance.now()
  try {
    const { highsSolver, highsStage2Solver } = await import('@gameseater/core/highs')
    const result = await solveTwoStage(event.data, highsSolver, highsStage2Solver)
    const reply: SolveReply = { result, ms: performance.now() - start }
    scope.postMessage(reply)
  } catch (error) {
    scope.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
