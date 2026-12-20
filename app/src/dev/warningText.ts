import type { Warning } from '@gameseater/core'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * A warning as one line of plain text, in the designs' words (docs/design/screens/tables), or the
 * spec's where the designs do not show it. The dev page names games and players by id; the plan
 * screen will use their names and place each line as docs/optimiser.md maps it.
 */
export function warningText(warning: Warning): string {
  switch (warning.type) {
    case 'off-count':
      return warning.side === 'below-min'
        ? `${warning.gameId}: Only ${plural(warning.confirmed, 'confirmed player')}, min ${warning.min}`
        : `${warning.gameId}: ${plural(warning.seated, 'player')}, max ${warning.max}`
    case 'no-teacher':
      return `${warning.gameId} has no teacher`
    case 'unranked-seat':
      return `${warning.playerId}: unranked seat at ${warning.gameId}`
    case 'maybe-unseated':
      return `${warning.playerId}: Maybe, not seated. No running game they ranked has a free seat`
  }
}
