/**
 * The Zod schema of the optimiser's input, with length and character caps, and a parser for it as
 * JSON text. Anything that takes an input from outside (the dev page today, the plan screen and the
 * API later) validates it here first.
 */
import { z } from 'zod'
import type { OptimiserInput, RankedGame } from './types.ts'

// Zod compiles schemas with `new Function` when it may. The app's CSP forbids that, and the probe
// alone is reported as a violation, so Zod runs without it everywhere.
z.config({ jitless: true })

export const OPTIMISER_LIMITS = Object.freeze({
  /** Players in one input, Yes and Maybe together. */
  players: 60,
  /** Games in one input: the spec caps suggestions at 30 a night. */
  games: 30,
  /** Most players a game may take (its maximum). */
  playersPerGame: 30,
  /** Longest id. A UUID is 36 characters. */
  idLength: 64,
  /** Largest weight (λ or M). */
  weight: 1000,
  /** Longest JSON text `parseOptimiserInputJson` reads. */
  jsonLength: 100_000,
})

/** Letters, digits, `-` and `_`: UUIDs and short test ids, and nothing that could be markup. */
const id = z
  .string()
  .min(1)
  .max(OPTIMISER_LIMITS.idLength)
  .regex(/^[A-Za-z0-9_-]+$/, 'use only letters, digits, - and _')

const count = z.number().int().min(2).max(OPTIMISER_LIMITS.playersPerGame)

const gameSchema = z
  .strictObject({
    id,
    createdAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    preferredPlayers: count,
    minPlayers: count,
    maxPlayers: count,
  })
  .refine((g) => g.minPlayers <= g.preferredPlayers && g.preferredPlayers <= g.maxPlayers, {
    message: 'needs minPlayers <= preferredPlayers <= maxPlayers',
  })

const rankedGameSchema = z.strictObject({
  gameId: id,
  rank: z.number().int().min(1).max(OPTIMISER_LIMITS.games),
  canTeach: z.boolean(),
})

/**
 * A list of ranked games, in any order, whose ranks are exactly 1 to n (FR-RP-2). The one statement of
 * that rule: a player's saved response (responses.ts) is held to it too.
 */
export const rankingOf = <T extends z.ZodType<RankedGame>>(rankedGame: T) =>
  z
    .array(rankedGame)
    .max(OPTIMISER_LIMITS.games)
    .refine((ranking) => new Set(ranking.map((r) => r.gameId)).size === ranking.length, {
      message: 'ranks a game more than once',
    })
    .refine((ranking) => ranking.map((r) => r.rank).sort((a, b) => a - b).every((rank, i) => rank === i + 1), {
      message: 'ranks must be 1 to n with no gaps or repeats',
    })

const playerSchema = z.strictObject({
  id,
  attendance: z.enum(['yes', 'maybe']),
  ranking: rankingOf(rankedGameSchema),
})

const weight = z.number().min(0).max(OPTIMISER_LIMITS.weight)

export const optimiserInputSchema: z.ZodType<OptimiserInput> = z
  .strictObject({
    players: z.array(playerSchema).max(OPTIMISER_LIMITS.players),
    games: z.array(gameSchema).max(OPTIMISER_LIMITS.games),
    weights: z.strictObject({ deviation: weight, unranked: weight }).optional(),
  })
  .superRefine((input, ctx) => {
    const unique = (ids: string[], path: 'players' | 'games') => {
      const seen = new Set<string>()
      ids.forEach((value, i) => {
        if (seen.has(value)) ctx.addIssue({ code: 'custom', path: [path, i, 'id'], message: `repeats the id ${value}` })
        seen.add(value)
      })
    }
    unique(input.players.map((p) => p.id), 'players')
    unique(input.games.map((g) => g.id), 'games')
    const games = new Set(input.games.map((g) => g.id))
    input.players.forEach((player, p) =>
      player.ranking.forEach((ranked, r) => {
        if (!games.has(ranked.gameId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['players', p, 'ranking', r, 'gameId'],
            message: `ranks ${ranked.gameId}, which is not a game in the input`,
          })
        }
      }),
    )
  })

export type ParsedInput = { ok: true; input: OptimiserInput } | { ok: false; error: string }

/** Reads an optimiser input from JSON text: refuses text over the length cap before parsing it. */
export function parseOptimiserInputJson(text: string): ParsedInput {
  if (text.length > OPTIMISER_LIMITS.jsonLength) {
    return { ok: false, error: `The input is over ${OPTIMISER_LIMITS.jsonLength.toLocaleString('en-GB')} characters.` }
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, error: 'The input is not valid JSON.' }
  }
  const parsed = optimiserInputSchema.safeParse(json)
  if (parsed.success) return { ok: true, input: parsed.data }
  const issues = parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
  return { ok: false, error: issues.join('\n') }
}
