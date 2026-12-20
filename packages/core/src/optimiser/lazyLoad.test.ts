import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OptimiserInput } from './types.ts'

/**
 * HiGHS is about 4 MB of WebAssembly and is loaded on the planning screen only, so nothing may pull
 * it in until a solve asks for it. The `highs` module is replaced by a mock that records being
 * loaded; the last test is the positive control that shows the mock sees a load when there is one.
 */
const loaded = vi.fn()

beforeEach(() => {
  loaded.mockClear()
  vi.resetModules()
  vi.doMock('highs', () => {
    loaded()
    return { default: () => Promise.reject(new Error('mock HiGHS')) }
  })
})

afterEach(() => {
  vi.doUnmock('highs')
})

const oneTable: OptimiserInput = {
  players: [
    { id: 'a', attendance: 'yes', ranking: [{ gameId: 'g', rank: 1, canTeach: true }] },
    { id: 'b', attendance: 'yes', ranking: [{ gameId: 'g', rank: 1, canTeach: false }] },
  ],
  games: [{ id: 'g', createdAt: 0, preferredPlayers: 2, minPlayers: 2, maxPlayers: 2 }],
}

describe('HiGHS is lazy-loaded', () => {
  it('importing the core entry does not load it', async () => {
    const core = await import('@gameseater/core')
    expect(core.DEFAULT_WEIGHTS).toBeDefined()
    expect(loaded).not.toHaveBeenCalled()
  })

  it('importing the solver entry does not load it', async () => {
    const { highsSolver } = await import('@gameseater/core/highs')
    expect(highsSolver.solve).toBeTypeOf('function')
    expect(loaded).not.toHaveBeenCalled()
  })

  it('the first solve loads it', async () => {
    const { highsSolver } = await import('@gameseater/core/highs')
    await expect(highsSolver.solve(oneTable)).rejects.toThrow('mock HiGHS')
    expect(loaded).toHaveBeenCalledTimes(1)
  })

  it('stage 2 with no Maybe to seat does not load it, and with one it does', async () => {
    const { highsStage2Solver } = await import('@gameseater/core/highs')
    const stage1 = {
      tables: [{ gameId: 'g', playerIds: ['a', 'b'] }],
      score: { rankSum: 2, deviation: 0, unrankedSeats: 0, total: 2 },
    }
    const games = [{ id: 'g', createdAt: 0, preferredPlayers: 2, minPlayers: 2, maxPlayers: 3 }]
    const withMaybe = (ranking: OptimiserInput['players'][number]['ranking']): OptimiserInput => ({
      games,
      players: [...oneTable.players, { id: 'm', attendance: 'maybe', ranking }],
    })

    // m ranked nothing, so has no seat: decided without HiGHS.
    const unseated = await highsStage2Solver.solve(withMaybe([]), stage1)
    expect(unseated).toEqual({ tables: [], unseated: ['m'], rankSum: 0 })
    expect(loaded).not.toHaveBeenCalled()

    // m ranked g, which has a seat left: a real stage 2 solve.
    const seatable = withMaybe([{ gameId: 'g', rank: 1, canTeach: false }])
    await expect(highsStage2Solver.solve(seatable, stage1)).rejects.toThrow('mock HiGHS')
    expect(loaded).toHaveBeenCalledTimes(1)
  })
})
