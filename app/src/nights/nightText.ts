import { playerRange, type NightDetail, type Suggestion } from '@gameseater/core'

/** How many a game takes: "3–4 players", or "2 players" when min and max are the same. */
export function playersText(game: Suggestion): string {
  const { min, max } = playerRange(game)
  return `${min === max ? min : `${min}–${max}`} players`
}

/** How many said Yes and Maybe. */
export function comingCounts({ attendees }: NightDetail): { yes: number; maybe: number } {
  const yes = attendees.filter(({ attendance }) => attendance === 'yes').length
  return { yes, maybe: attendees.length - yes }
}
