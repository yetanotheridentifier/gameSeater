import type { Warning } from '@gameseater/core'
import { tableWarning } from '../tables/planText.ts'

/**
 * A warning as one line of plain text, in the plan screen's words where it has them (tables/planText.ts).
 * The dev page names games and players by id; the plan screen places each warning as docs/optimiser.md
 * maps it.
 */
export function warningText(warning: Warning): string {
  switch (warning.type) {
    case 'off-count':
      return `${warning.gameId}: ${tableWarning(warning)}`
    case 'no-teacher':
      return `${warning.gameId} has no teacher`
    case 'unranked-seat':
      return `${warning.playerId}: unranked seat at ${warning.gameId}`
    case 'yes-unseated':
      return `${warning.playerId}: said Yes, not seated`
    case 'maybe-unseated':
      return `${warning.playerId}: Maybe, not seated. No running game they ranked has a free seat`
  }
}
