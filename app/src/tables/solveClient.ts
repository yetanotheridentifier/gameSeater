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
 * solves reuse the HiGHS it has loaded. One solve at a time: the page waits for each. A worker that
 * fails is dropped, so the next solve starts a fresh one: it may have failed for want of a connection
 * to fetch HiGHS with.
 */
export function solveInWorker(input: OptimiserInput): Promise<SolveReply> {
  worker ??= new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' })
  const current = worker
  return new Promise((resolve, reject) => {
    const fail = (message: string) => {
      current.terminate()
      if (worker === current) worker = undefined
      reject(new Error(message))
    }
    current.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data
      if ('error' in reply) fail(reply.error)
      else resolve(reply)
    }
    current.onerror = event => fail(event.message || 'The solver worker failed')
    current.postMessage(input)
  })
}
