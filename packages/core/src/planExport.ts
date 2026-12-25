/**
 * The plain text an organiser shares for a published plan (FR-TP-6): the night, each table with who is
 * teaching, who is coming but has no seat, and a link to the whole plan. The tables are the plan as members
 * see it, so no rank, pick, score or warning is in it but a table with no teacher. Who has no seat is the
 * one thing it adds, which the app shows only to whoever manages the night.
 */
import { nightTime } from './nights.ts'
import type { PublishedTable } from './plans.ts'

export type PlanExportNight = {
  groupName: string
  /** ISO start time; written in the viewer's time zone. */
  startsAt: string
  location: string
  /** Where members open the plan, from `nightLink`. */
  link: string
}

/** What members read at a table with nobody teaching. */
export const NO_TEACHER = 'No teacher: someone will need to learn the rules first'

const FORMER_PLAYER = 'Former player'

type NamedPlayer = { displayName: string | null; maybe: boolean; teaching?: boolean }

/**
 * `notSeated` is everyone coming with no seat at these tables, in the order `unseatedPlayers` puts them;
 * their line is left out when there are none. `updated` puts "Updated plan" first, for a plan that replaces one members already had; the whole plan
 * follows, not only what changed. `timeZone` is the night's, so the text reads the same for whoever shares
 * it; left out, it uses this device's.
 */
export function planExportText(
  { groupName, startsAt, location, link }: PlanExportNight,
  tables: readonly PublishedTable[],
  notSeated: readonly { displayName: string; maybe: boolean }[],
  updated: boolean,
  timeZone?: string,
): string {
  const { date, time } = nightTime(startsAt, timeZone)
  const names = (players: readonly NamedPlayer[]) =>
    players
      .map(
        ({ displayName, maybe, teaching }) =>
          `${displayName ?? FORMER_PLAYER}${teaching ? ' (teaching)' : maybe ? ' (if coming)' : ''}`,
      )
      .join(', ')
  return [
    ...(updated ? ['Updated plan'] : []),
    `${groupName} · ${date}, ${time}`,
    location,
    ...tables.flatMap(({ number, gameName, players }) => [
      '',
      `Table ${number}: ${gameName}`,
      ...(players.some(({ teaching }) => teaching) ? [] : [NO_TEACHER]),
      names(players),
    ]),
    ...(notSeated.length > 0 ? ['', `Not seated: ${names(notSeated)}`] : []),
    '',
    `Full plan: ${link}`,
  ].join('\n')
}
