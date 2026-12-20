import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { benchmarkInput, type OptimiserInput, type TwoStageResult } from '@gameseater/core'
import DevPage, { type SolveReply } from './DevPage.tsx'

afterEach(cleanup)

const result: TwoStageResult = {
  status: 'optimal',
  plan: {
    tables: [{ gameId: 'x', playerIds: ['a'] }],
    score: { rankSum: 1, deviation: 1, unrankedSeats: 0, total: 2.5 },
  },
  maybes: { tables: [{ gameId: 'x', playerIds: ['m'] }], unseated: ['n'], rankSum: 1 },
  warnings: [
    { type: 'off-count', gameId: 'x', side: 'below-min', confirmed: 1, min: 2 },
    { type: 'maybe-unseated', playerId: 'n' },
  ],
}

function setup(reply: SolveReply = { result, ms: 12.3 }) {
  const solve = vi.fn<(input: OptimiserInput) => Promise<SolveReply>>(() => Promise.resolve(reply))
  render(<DevPage solve={solve} />)
  const input = screen.getByLabelText('Input JSON') as HTMLTextAreaElement
  return { solve, input }
}

describe('DevPage', () => {
  it('loads the benchmark input for the chosen seed', () => {
    const { input } = setup()
    fireEvent.change(screen.getByLabelText('Benchmark seed'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Load benchmark' }))
    expect(JSON.parse(input.value)).toEqual(benchmarkInput(3))
  })

  it('solves the input and shows the plan, the score, the warnings and the time of each solve', async () => {
    const { solve, input } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Load benchmark' }))
    fireEvent.click(screen.getByRole('button', { name: 'Solve' }))
    expect(await screen.findByText('Solve 1: 12 ms')).toBeDefined()
    expect(solve).toHaveBeenCalledWith(JSON.parse(input.value))

    expect(screen.getByText('x: a + Maybes m')).toBeDefined()
    expect(screen.getByText('Total 2.5: rank sum 1, deviation 1, unranked seats 0. Maybe rank sum 1')).toBeDefined()
    expect(screen.getByText('x: Only 1 confirmed player, min 2 (blocks publishing)')).toBeDefined()
    expect(screen.getByText('n: Maybe, not seated. No running game they ranked has a free seat')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Solve' }))
    expect(await screen.findByText('Solve 2: 12 ms')).toBeDefined()
  })

  it('refuses an invalid input without solving it', () => {
    const { solve, input } = setup()
    fireEvent.change(input, { target: { value: '{"players": [], "games": [], "extra": 1}' } })
    fireEvent.click(screen.getByRole('button', { name: 'Solve' }))
    expect(screen.getByRole('alert').textContent).toMatch(/extra/)
    expect(solve).not.toHaveBeenCalled()
  })

  it('says when there is no game to seat anyone at', async () => {
    setup({ result: { status: 'no-games' }, ms: 0.4 })
    fireEvent.click(screen.getByRole('button', { name: 'Load benchmark' }))
    fireEvent.click(screen.getByRole('button', { name: 'Solve' }))
    expect(await screen.findByText('No games: there is nothing to seat anyone at.')).toBeDefined()
  })
})
