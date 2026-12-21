import {
  assessPlan,
  movePlayer,
  planInput,
  type NightResponses,
  type OptimiserInput,
  type PlanTable,
  type Suggestion,
  type Warning,
} from '@gameseater/core'

/** The plan screens' words for a plan (docs/design/screens/tables). What they report is worked out in core. */

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** "3 players · best 3", beside a table's number. */
export const countsText = (players: number, best: number) => `${plural(players, 'player')} · best ${best}`

/** "1st", "2nd", "11th". */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13
  return `${n}${(!teen && ['th', 'st', 'nd', 'rd'][n % 10]) || 'th'}`
}

/** What to call someone in a sentence: a name that ends in an initial goes without it. */
export const firstName = (displayName: string) => displayName.replace(/\s+\p{L}\.?$/u, '')

/** Where a player ranked a game, or undefined if they did not. */
export const rankOf = ({ ranking }: Pick<NightResponses[number], 'ranking'>, gameId: string) =>
  ranking.find(ranked => ranked.gameId === gameId)?.rank

/** "4 got their 1st choice, 2 their 2nd.": the picks of everyone who said Yes and has a seat (FR-TP-3). */
export function scoreLine({ players }: OptimiserInput, tables: readonly PlanTable[]): string {
  const counts = new Map<number, number>()
  for (const player of players.filter(({ attendance }) => attendance === 'yes')) {
    const at = tables.find(({ playerIds }) => playerIds.includes(player.id))
    if (!at) continue
    const rank = rankOf(player, at.gameId) ?? Infinity
    counts.set(rank, (counts.get(rank) ?? 0) + 1)
  }
  if (counts.size === 0) return 'Nobody who said Yes has a seat.'
  const parts = [...counts]
    .sort(([a], [b]) => a - b)
    .map(([rank, count], i) => {
      const what = rank === Infinity ? "a game they didn't rank" : `their ${ordinal(rank)}${i === 0 ? ' choice' : ''}`
      return `${count} ${i === 0 ? 'got ' : ''}${what}`
    })
  return `${parts.join(', ')}.`
}

/** A warning about a whole table, for under its name. */
export function tableWarning(warning: Extract<Warning, { type: 'off-count' | 'no-teacher' }>): string {
  if (warning.type === 'no-teacher') return 'No teacher'
  return warning.side === 'below-min'
    ? `Only ${plural(warning.confirmed, 'confirmed player')}, min ${warning.min}`
    : `${plural(warning.seated, 'player')}, max ${warning.max}`
}

export type MoveOption = {
  /** Null for no seat. */
  gameId: string | null
  name: string
  /** The player's pick, and what the move does to the plan. */
  text: string
  /** The move breaks a rule: shown as a warning, but still allowed (FR-TP-4). */
  problem: boolean
  /** Where the player is now. */
  current: boolean
}

/** Everywhere a player could go (MovePlayer): where they are, the running tables, other games, then no seat. */
export function moveOptions(
  responses: NightResponses,
  games: readonly Suggestion[],
  tables: readonly PlanTable[],
  playerId: string,
): MoveOption[] {
  const input = planInput(responses, games)
  const player = responses.find(response => response.playerId === playerId)!
  const name = firstName(player.displayName)
  const at = tables.find(({ playerIds }) => playerIds.includes(playerId))

  const toGame = ({ id: gameId, name: gameName }: Suggestion): MoveOption => {
    const current = gameId === at?.gameId
    const rank = rankOf(player, gameId)
    const pick = rank === undefined ? `${name} didn't rank this` : `${name}'s ${ordinal(rank)} choice`
    if (current) return { gameId, name: gameName, text: pick, problem: false, current }

    const after = movePlayer(input, tables, playerId, gameId)
    const { warnings } = assessPlan(input, after)
    const broken = warnings.filter(warning => 'gameId' in warning && warning.gameId === gameId)
    const count = broken.find(warning => warning.type === 'off-count')
    const untaught = broken.some(({ type }) => type === 'no-teacher')
    const seated = after.find(table => table.gameId === gameId)!.playerIds.length
    const changes: string[] = []
    if (tables.some(table => table.gameId === gameId)) {
      const limit =
        count?.side === 'above-max'
          ? ` (max ${count.max})`
          : count
            ? `${count.confirmed < seated ? `, ${count.confirmed} confirmed` : ''} (min ${count.min})`
            : ''
      changes.push(`table goes to ${seated}${limit}`, ...(untaught ? ['no teacher'] : []))
    } else {
      const needs = untaught
        ? 'a teacher'
        : count?.side === 'below-min' && plural(count.min - count.confirmed, 'more player')
      changes.push(`not running${needs ? `, needs ${needs}` : ''}`)
    }
    return { gameId, name: gameName, text: [pick, ...changes].join(' · '), problem: broken.length > 0, current }
  }

  const left = at && at.playerIds.length - 1
  const leaves = games.find(({ id }) => id === at?.gameId)?.name
  const unseated: MoveOption = {
    gameId: null,
    name: 'Not seated',
    text: !at ? 'Has no seat now' : left ? `Leaves ${leaves} with ${plural(left, 'player')}` : `${leaves} no longer runs`,
    problem: false,
    current: !at,
  }
  const running = (gameId: string) => tables.some(table => table.gameId === gameId)
  const options = [
    ...games.filter(({ id }) => running(id)),
    ...games.filter(({ id }) => !running(id)),
  ].map(toGame)
  return [...options, unseated].sort((a, b) => Number(b.current) - Number(a.current))
}
