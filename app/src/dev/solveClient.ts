import type { OptimiserInput, TwoStageResult } from '@gameseater/core'

/** A solve's result and how long it took in the worker, in milliseconds. */
export interface SolveReply {
  result: TwoStageResult
  ms: number
}

export type WorkerReply = SolveReply | { error: string }

let worker: Worker | undefined

/**
 * Solves both stages in the optimiser's Web Worker, started on the first solve and kept, so later
 * solves reuse the HiGHS it has loaded. One solve at a time: the page waits for each.
 */
export function solveInWorker(input: OptimiserInput): Promise<SolveReply> {
  worker ??= new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' })
  const current = worker
  return new Promise((resolve, reject) => {
    current.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data
      if ('error' in reply) reject(new Error(reply.error))
      else resolve(reply)
    }
    current.onerror = (event) => reject(new Error(event.message || 'The solver worker failed'))
    current.postMessage(input)
  })
}
