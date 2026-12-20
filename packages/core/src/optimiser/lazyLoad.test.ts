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
})
