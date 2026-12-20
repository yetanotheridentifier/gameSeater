import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { anyInputArb, inputArb } from './arbitraries.ts'
import { benchmarkInput } from './benchmarkInput.ts'
import { game, yes } from './fixtures.ts'
import { OPTIMISER_LIMITS, optimiserInputSchema, parseOptimiserInputJson } from './schema.ts'
import type { OptimiserInput } from './types.ts'

const valid: OptimiserInput = {
  games: [game('x', 0, 2, 2, 3), game('y', 1, 3, 2, 4)],
  players: [yes('a', 'x*', 'y'), yes('b', 'y*')],
}

/** A copy of `valid` changed by `edit`. */
function changed(edit: (input: OptimiserInput) => void): unknown {
  const copy = JSON.parse(JSON.stringify(valid)) as OptimiserInput
  edit(copy)
  return copy
}

describe('optimiser input schema', () => {
  it('accepts a valid input and returns it unchanged', () => {
    expect(optimiserInputSchema.parse(valid)).toEqual(valid)
  })

  it('accepts the benchmark input', () => {
    for (const seed of [0, 1, 2]) expect(optimiserInputSchema.parse(benchmarkInput(seed))).toEqual(benchmarkInput(seed))
  })

  it('accepts every generated input', () => {
    fc.assert(
      fc.property(fc.oneof(inputArb({ maxYesPlayers: 16, maxDecoyGames: 4, maxMaybePlayers: 4 }), anyInputArb({ maxYesPlayers: 12, maxGames: 5, maxMaybePlayers: 4 })), (input) => {
        expect(optimiserInputSchema.safeParse(input).success).toBe(true)
      }),
      { numRuns: 200 },
    )
  })

  it.each<[string, unknown]>([
    ['a rank list with a gap', changed((i) => { i.players[0]!.ranking[1]!.rank = 3 })],
    ['a rank list with a repeated rank', changed((i) => { i.players[0]!.ranking[1]!.rank = 1 })],
    ['a rank list naming a game twice', changed((i) => { i.players[0]!.ranking[1]!.gameId = 'x' })],
    ['a ranking of a game not in the input', changed((i) => { i.players[1]!.ranking[0]!.gameId = 'z' })],
    ['two players with one id', changed((i) => { i.players[1]!.id = 'a' })],
    ['two games with one id', changed((i) => { i.games[1]!.id = 'x' })],
    ['an id with markup in it', changed((i) => { i.players[0]!.id = '<script>' })],
    ['an empty id', changed((i) => { i.games[0]!.id = '' })],
    ['an id over the length cap', changed((i) => { i.players[0]!.id = 'p'.repeat(OPTIMISER_LIMITS.idLength + 1) })],
    ['a minimum below 2', changed((i) => { i.games[0]!.minPlayers = 1 })],
    ['a preferred count below the minimum', changed((i) => { i.games[1]!.preferredPlayers = 1 })],
    ['a maximum below the preferred count', changed((i) => { i.games[1]!.maxPlayers = 2 })],
    ['a maximum over the cap', changed((i) => { i.games[1]!.maxPlayers = OPTIMISER_LIMITS.playersPerGame + 1 })],
    ['a fractional count', changed((i) => { i.games[1]!.preferredPlayers = 2.5 })],
    ['an attendance other than yes or maybe', changed((i) => { (i.players[0] as { attendance: string }).attendance = 'no' })],
    ['a negative weight', changed((i) => { i.weights = { deviation: -1, unranked: 100 } })],
    ['a weight over the cap', changed((i) => { i.weights = { deviation: 1.5, unranked: OPTIMISER_LIMITS.weight + 1 } })],
    ['an unknown field', changed((i) => { (i as unknown as Record<string, unknown>).extra = 1 })],
    [
      'more players than the cap',
      changed((i) => {
        i.players = Array.from({ length: OPTIMISER_LIMITS.players + 1 }, (_, n) => yes(`p${n}`, 'x'))
      }),
    ],
    [
      'more games than the cap',
      changed((i) => {
        i.games = Array.from({ length: OPTIMISER_LIMITS.games + 1 }, (_, n) => game(`g${n}`, n, 2, 2, 3))
        i.players = []
      }),
    ],
  ])('rejects %s', (_, input) => {
    expect(optimiserInputSchema.safeParse(input).success).toBe(false)
  })
})

describe('parseOptimiserInputJson', () => {
  it('parses valid JSON into an input', () => {
    expect(parseOptimiserInputJson(JSON.stringify(valid))).toEqual({ ok: true, input: valid })
  })

  it('accepts the benchmark input as pretty-printed JSON, inside the length cap', () => {
    const text = JSON.stringify(benchmarkInput(1), null, 2)
    expect(text.length).toBeLessThan(OPTIMISER_LIMITS.jsonLength)
    expect(parseOptimiserInputJson(text)).toEqual({ ok: true, input: benchmarkInput(1) })
  })

  it('refuses text over the length cap before parsing it', () => {
    const text = `${JSON.stringify(valid)}${' '.repeat(OPTIMISER_LIMITS.jsonLength)}`
    const result = parseOptimiserInputJson(text)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/characters/)
  })

  it('reports text that is not JSON', () => {
    const result = parseOptimiserInputJson('{ players: ')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/JSON/)
  })

  it('reports where an invalid input is wrong', () => {
    const result = parseOptimiserInputJson(JSON.stringify(changed((i) => { i.games[0]!.minPlayers = 1 })))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/games\.0\.minPlayers/)
  })
})
