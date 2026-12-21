import { useState } from 'react'
import {
  benchmarkInput,
  BENCHMARK_GAMES,
  BENCHMARK_PLAYERS,
  blocksPublishing,
  parseOptimiserInputJson,
  type OptimiserInput,
  type TwoStageResult,
} from '@gameseater/core'
import type { SolveReply } from '../tables/solveClient.ts'
import { warningText } from './warningText.ts'

export type { SolveReply }

interface Props {
  /** Solves both stages: the optimiser's Web Worker in the app, a stand-in in tests. */
  solve: (input: OptimiserInput) => Promise<SolveReply>
}

/**
 * The optimiser dev page, in preview builds only (docs/operations.md): paste an input, or load the
 * benchmark, and see the plan, its score, its warnings and the time of every solve. Plain on
 * purpose: it is a tool for checking the optimiser, not a screen of the app.
 */
export default function DevPage({ solve }: Props) {
  const [seed, setSeed] = useState('1')
  const [text, setText] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<TwoStageResult>()
  const [times, setTimes] = useState<number[]>([])

  const loadBenchmark = () => {
    setText(JSON.stringify(benchmarkInput(Number(seed) || 0), null, 2))
    setError(undefined)
  }

  const run = async () => {
    const parsed = parseOptimiserInputJson(text)
    if (!parsed.ok) {
      setError(parsed.error)
      return
    }
    setError(undefined)
    setBusy(true)
    try {
      const reply = await solve(parsed.input)
      setResult(reply.result)
      setTimes((previous) => [...previous, reply.ms])
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
      <h1 className="text-2xl font-semibold">Optimiser dev page</h1>
      <p className="text-sm">gameSeater optimiser dev page, in preview builds only.</p>

      <div className="flex items-end gap-2">
        <label className="flex flex-col text-sm">
          Benchmark seed
          <input
            className="w-24 rounded border px-2 py-1"
            inputMode="numeric"
            value={seed}
            onChange={(event) => setSeed(event.target.value)}
          />
        </label>
        <button type="button" className="rounded border px-3 py-1" onClick={loadBenchmark}>
          Load benchmark
        </button>
        <span className="text-sm">
          {BENCHMARK_PLAYERS} players x {BENCHMARK_GAMES} games
        </span>
      </div>

      <label className="flex flex-col text-sm">
        Input JSON
        <textarea
          className="h-48 rounded border p-2 font-mono text-xs"
          spellCheck={false}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>

      <button type="button" className="rounded border px-3 py-2 font-semibold" disabled={busy} onClick={run}>
        Solve
      </button>

      {error && (
        <pre role="alert" className="whitespace-pre-wrap text-sm">
          {error}
        </pre>
      )}

      {times.length > 0 && (
        <section>
          <h2 className="font-semibold">Solve times</h2>
          <ol aria-label="Solve times">
            {times.map((ms, i) => (
              <li key={i}>{`Solve ${i + 1}: ${Math.round(ms)} ms`}</li>
            ))}
          </ol>
        </section>
      )}

      {result && <Result result={result} />}
    </main>
  )
}

function Result({ result }: { result: TwoStageResult }) {
  if (result.status === 'no-games') return <p>No games: there is nothing to seat anyone at.</p>
  const { plan, maybes, warnings } = result
  const { score } = plan
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-semibold">Plan</h2>
      <p>{`Total ${score.total}: rank sum ${score.rankSum}, deviation ${score.deviation}, unranked seats ${score.unrankedSeats}. Maybe rank sum ${maybes.rankSum}`}</p>
      <ul aria-label="Tables">
        {plan.tables.map((table) => {
          const maybeIds = maybes.tables.find((t) => t.gameId === table.gameId)?.playerIds ?? []
          const suffix = maybeIds.length > 0 ? ` + Maybes ${maybeIds.join(', ')}` : ''
          return <li key={table.gameId}>{`${table.gameId}: ${table.playerIds.join(', ')}${suffix}`}</li>
        })}
      </ul>
      <h2 className="font-semibold">Warnings</h2>
      {warnings.length === 0 ? (
        <p>None</p>
      ) : (
        <ul aria-label="Warnings">
          {warnings.map((warning, i) => (
            <li key={i}>{`${warningText(warning)}${blocksPublishing(warning) ? ' (blocks publishing)' : ''}`}</li>
          ))}
        </ul>
      )}
    </section>
  )
}
