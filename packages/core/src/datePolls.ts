/**
 * Date polls (FR-DP-1 to 9): a night made before its date is known. The request bodies of the date poll
 * endpoints, which the client and the Worker validate with these same schemas, and the tally of each
 * option that every member sees. The options themselves, and how a night shows them, are in nights.ts.
 */
import { z } from 'zod'
import { DATE_POLL_LIMITS, dateOptionIdSchema, dateOptionsSchema, locationSchema, type DateOptionView } from './nights.ts'
import { replySchema, type Reply } from './responses.ts'
import { playerRange, type GameDetails } from './suggestions.ts'

/**
 * `PUT /nights/:nightId/date-options`, for the organiser and group admins (FR-DP-5): the options the night
 * is to have. An option already there keeps its ID, start and answers; one left out goes with its answers.
 */
export const replaceDateOptionsBodySchema = z.strictObject({ options: dateOptionsSchema })
export type ReplaceDateOptionsBody = z.infer<typeof replaceDateOptionsBodySchema>

/**
 * `PUT /nights/:nightId/my-date-answers` (FR-DP-2): all of the caller's answers, which replace the ones
 * before. At most one per option, and an option left out is unanswered. `best` is the one option marked
 * Best for me, or null, and needs a Yes or Maybe on that option.
 */
export const saveDateAnswersBodySchema = z
  .strictObject({
    answers: z
      .array(z.strictObject({ optionId: dateOptionIdSchema, answer: replySchema }))
      .max(DATE_POLL_LIMITS.optionsMax)
      .refine(list => new Set(list.map(entry => entry.optionId)).size === list.length, 'must answer each option once'),
    best: dateOptionIdSchema.nullable(),
  })
  .refine(
    ({ answers, best }) =>
      best === null || answers.some(entry => entry.optionId === best && entry.answer !== 'no'),
    { path: ['best'], message: 'must be an option answered Yes or Maybe' },
  )
export type SaveDateAnswersBody = z.infer<typeof saveDateAnswersBodySchema>

/**
 * `POST /nights/:nightId/pick-date`, for the organiser and group admins (FR-DP-6): the option that becomes
 * the night's date, and its location, which a night with none must be given.
 */
export const pickDateBodySchema = z.strictObject({ optionId: dateOptionIdSchema, location: locationSchema.optional() })
export type PickDateBody = z.infer<typeof pickDateBodySchema>

export type TallyOption = { id: string; startsAt: string }
export type TallyAnswer = { optionId: string; playerId: string; answer: Reply; best: boolean }
export type TallyGame = Pick<GameDetails, 'preferredPlayers' | 'minPlayers' | 'maxPlayers'> & { suggestedBy: string }

/**
 * Each option as `viewerId` sees it (FR-DP-4), in the order given: Yes, Maybe and Best for me counts, the
 * viewer's own answer, and whether it is Enough. An option is Enough when its Yes count is at least the
 * smallest min players among the games suggested by the members who said Yes to it; with none of their
 * games, it is not. `answers` and `games` are current members' and live games only.
 */
export function dateOptionTallies(
  options: readonly TallyOption[],
  answers: readonly TallyAnswer[],
  games: readonly TallyGame[],
  viewerId: string,
): DateOptionView[] {
  return options.map(option => {
    const own = answers.filter(entry => entry.optionId === option.id)
    const yes = new Set(own.filter(entry => entry.answer === 'yes').map(entry => entry.playerId))
    const fewest = games.filter(game => yes.has(game.suggestedBy)).map(game => playerRange(game).min)
    const mine = own.find(entry => entry.playerId === viewerId)
    return {
      id: option.id,
      startsAt: option.startsAt,
      yes: yes.size,
      maybe: own.filter(entry => entry.answer === 'maybe').length,
      best: own.filter(entry => entry.best).length,
      enough: fewest.length > 0 && yes.size >= Math.min(...fewest),
      myAnswer: mine?.answer ?? null,
      myBest: mine?.best ?? false,
    }
  })
}

/**
 * Whether every option of a night with no date has started, so it can no longer be picked and the night
 * is listed under Past, as "No date picked" (FR-DP-8).
 */
export function everyOptionPassed(startsAt: readonly string[], now: Date): boolean {
  const at = now.toISOString()
  return startsAt.every(start => start <= at)
}
