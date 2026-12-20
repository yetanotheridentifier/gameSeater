/**
 * Hand-built optimiser fixtures with hand-computed optimal plans. Every fixture has 8 or fewer Yes
 * players, so the brute-force oracle checks each one too.
 *
 * Weights are the spec defaults (λ = 1.5, M = 100) unless a fixture says otherwise. Arithmetic in the
 * comments reads "rank sum + λ · deviation + M · unranked seats". Readings of the spec that a score
 * depends on are listed in docs/optimiser.md; the ones a fixture exercises are noted beside it.
 */
import type { OptimiserGame, OptimiserInput, OptimiserPlayer, Stage1Result } from './types.ts'

export interface Fixture {
  name: string
  input: OptimiserInput
  expected: Stage1Result
}

export function game(id: string, createdAt: number, preferred: number, min: number, max: number): OptimiserGame {
  return { id, createdAt, preferredPlayers: preferred, minPlayers: min, maxPlayers: max }
}

/**
 * A player and their ranked list, most wanted first. A trailing `*` on a game id means "can teach":
 * `yes('a', 'x*', 'y')` ranks x first (and can teach it), y second.
 */
function player(id: string, attendance: 'yes' | 'maybe', games: string[]): OptimiserPlayer {
  return {
    id,
    attendance,
    ranking: games.map((g, i) => ({
      gameId: g.replace('*', ''),
      rank: i + 1,
      canTeach: g.endsWith('*'),
    })),
  }
}
export const yes = (id: string, ...games: string[]) => player(id, 'yes', games)
export const maybe = (id: string, ...games: string[]) => player(id, 'maybe', games)

function optimal(
  tables: Record<string, string[]>,
  rankSum: number,
  deviation: number,
  unrankedSeats: number,
  total: number,
): Stage1Result {
  return {
    status: 'optimal',
    plan: {
      tables: Object.entries(tables).map(([gameId, playerIds]) => ({ gameId, playerIds })),
      score: { rankSum, deviation, unrankedSeats, total },
    },
  }
}

/** Four players who all rank x first and y second and can teach both. */
const fourAlike = ['a', 'b', 'c', 'd'].map((id) => yes(id, 'x*', 'y*'))

export const fixtures: Fixture[] = [
  {
    // x{a,b}: ranks 1 + 1 = 2; deviation |2 - 2| = 0; no unranked seat. Total 2.
    name: 'trivial: two players, one game, one teacher',
    input: { games: [game('x', 0, 2, 2, 3)], players: [yes('a', 'x*'), yes('b', 'x')] },
    expected: optimal({ x: ['a', 'b'] }, 2, 0, 0, 2),
  },
  {
    // Both prefer x, but nobody can teach it, and a 1-1 split breaks both minimums.
    // y{a,b}: ranks 2 + 2 = 4; deviation 0. Total 4 (x{a,b} would score 2 without the teacher rule).
    name: 'teacher rule forces a worse rank',
    input: {
      games: [game('x', 0, 2, 2, 2), game('y', 1, 2, 2, 2)],
      players: [yes('a', 'x', 'y*'), yes('b', 'x', 'y')],
    },
    expected: optimal({ y: ['a', 'b'] }, 4, 0, 0, 4),
  },
  {
    // Five players, all rank x first, y second, all teach both. |x| in {0, 3, 4} (min 3, max 4) and
    // |y| in {0, 2} (min = max = 2) with |x| + |y| = 5 leaves only (3, 2).
    // Ranks 3·1 + 2·2 = 7; deviation |3 - 4| + |2 - 2| = 1; total 7 + 1.5 · 1 = 8.5.
    // Ten seatings tie; the tie-break gives x to the three smallest ids.
    name: 'min and max bounds decide the table sizes',
    input: {
      games: [game('x', 0, 4, 3, 4), game('y', 1, 2, 2, 2)],
      players: ['a', 'b', 'c', 'd', 'e'].map((id) => yes(id, 'x*', 'y*')),
    },
    expected: optimal({ x: ['a', 'b', 'c'], y: ['d', 'e'] }, 7, 1, 0, 8.5),
  },
  {
    // x: preferred 2, bounds 2 to 4; y: exactly 2. Valid sizes (|x|, |y|): (4, 0) or (2, 2).
    // (4, 0): ranks 4, deviation |4 - 2| = 2, total 4 + 2λ = 7.
    // (2, 2): ranks 1 + 1 + 2 + 2 = 6, deviation 0, total 6. With λ = 1.5 the split wins.
    name: 'deviation trade-off: λ = 1.5 splits the group',
    input: { games: [game('x', 0, 2, 2, 4), game('y', 1, 2, 2, 2)], players: fourAlike },
    expected: optimal({ x: ['a', 'b'], y: ['c', 'd'] }, 6, 0, 0, 6),
  },
  {
    // Same input with λ = 0.5: (4, 0) costs 4 + 2 · 0.5 = 5, the split still costs 6.
    name: 'deviation trade-off: λ = 0.5 keeps everyone at the favourite',
    input: {
      games: [game('x', 0, 2, 2, 4), game('y', 1, 2, 2, 2)],
      players: fourAlike,
      weights: { deviation: 0.5, unranked: 100 },
    },
    expected: optimal({ x: ['a', 'b', 'c', 'd'] }, 4, 2, 0, 5),
  },
  {
    // Same input with λ = 1: (4, 0) costs 4 + 2 · 1 = 6, the split costs 6: a tie. The tie-break
    // compares seatings player by player in id order: (x, x, x, x) comes before (x, x, y, y).
    name: 'deviation trade-off: λ = 1 ties, and the tie-break keeps everyone at x',
    input: {
      games: [game('x', 0, 2, 2, 4), game('y', 1, 2, 2, 2)],
      players: fourAlike,
      weights: { deviation: 1, unranked: 100 },
    },
    expected: optimal({ x: ['a', 'b', 'c', 'd'] }, 4, 2, 0, 6),
  },
  {
    // x: 2 to 3 players, only a teaches it. y: exactly 2, only d ranks or teaches it. z: nobody can
    // teach it, so it never runs. x cannot hold all four, so y runs with d and one of b or c, who
    // sits unranked. a stays at x as its only teacher.
    // y{b,d}: ranks a 1 + c 2 (x is c's second choice) + d 1 = 4, one unranked seat: 4 + 100 = 104.
    // y{c,d}: ranks a 1 + b 1 + d 1 = 3, one unranked seat: 3 + 100 = 103. Deviation 0 in both.
    // Reading: an unranked seat adds M and nothing to the rank sum.
    name: 'unranked seat (M) as the last resort, given to whoever loses least',
    input: {
      games: [game('x', 0, 2, 2, 3), game('y', 1, 2, 2, 2), game('z', 2, 2, 2, 2)],
      players: [yes('a', 'x*'), yes('b', 'x'), yes('c', 'z', 'x'), yes('d', 'y*')],
    },
    expected: optimal({ x: ['a', 'b'], y: ['c', 'd'] }, 3, 0, 1, 103),
  },
  {
    // Both at x: ranks 1 + 2 = 3; both at y: ranks 2 + 1 = 3; a split breaks the minimums. A tie.
    // y was suggested first (createdAt 100 against 200), so a, the smallest id, gets y. The games
    // are listed x first and x has the smaller id: neither may matter.
    name: 'tie resolved by suggestion creation time',
    input: {
      games: [game('x', 200, 2, 2, 2), game('y', 100, 2, 2, 2)],
      players: [yes('a', 'x*', 'y*'), yes('b', 'y*', 'x*')],
    },
    expected: optimal({ y: ['a', 'b'] }, 3, 0, 0, 3),
  },
  {
    // As above with equal creation times: the game id decides, so p comes before q.
    name: 'tie resolved by game id when creation times are equal',
    input: {
      games: [game('q', 5, 2, 2, 2), game('p', 5, 2, 2, 2)],
      players: [yes('a', 'q*', 'p*'), yes('b', 'p*', 'q*')],
    },
    expected: optimal({ p: ['a', 'b'] }, 3, 0, 0, 3),
  },
  {
    // Every 2-2 split scores 1 + 1 + 2 + 2 = 6 (all four at x breaks its maximum of 2): six tied
    // seatings. Players listed in reverse; the two smallest ids still get the earliest game.
    name: 'tie resolved by player id, whatever the input order',
    input: {
      games: [game('x', 0, 2, 2, 2), game('y', 1, 2, 2, 2)],
      players: [...fourAlike].reverse(),
    },
    expected: optimal({ x: ['a', 'b'], y: ['c', 'd'] }, 6, 0, 0, 6),
  },
  {
    // m can teach x but is a Maybe, and a teacher must be a Yes player (FR-TP-5); stage 1 leaves m
    // out. No Yes player teaches x, so a and b go to y: ranks 2 + 2 = 4, deviation 0. Total 4.
    name: 'a Maybe who can teach does not count as a teacher',
    input: {
      games: [game('x', 0, 2, 2, 3), game('y', 1, 2, 2, 2)],
      players: [yes('a', 'x', 'y'), yes('b', 'x', 'y*'), maybe('m', 'x*')],
    },
    expected: optimal({ y: ['a', 'b'] }, 4, 0, 0, 4),
  },
  {
    // Nobody seated, no table runs: every term is 0.
    name: 'no Yes players gives an empty plan',
    input: { games: [game('x', 0, 2, 2, 3)], players: [maybe('m', 'x*')] },
    expected: optimal({}, 0, 0, 0, 0),
  },
  {
    // The only game has no teacher, so under the hard rules no table may run, yet both Yes players
    // must sit. Softened: x runs without a teacher. x{a,b}: ranks 1 + 1 = 2, deviation 0. Total 2.
    name: 'softened: no teacher for the only game',
    input: { games: [game('x', 0, 2, 2, 2)], players: [yes('a', 'x'), yes('b', 'x')] },
    expected: optimal({ x: ['a', 'b'] }, 2, 0, 0, 2),
  },
  {
    // One Yes player cannot reach any table's minimum of 2. Softened: a sits at x alone, one seat
    // short. Rank 1; deviation |1 - 2| = 1. Total 1 + 1.5 = 2.5.
    name: 'softened: one Yes player cannot meet a minimum',
    input: { games: [game('x', 0, 2, 2, 3)], players: [yes('a', 'x*')] },
    expected: optimal({ x: ['a'] }, 1, 1, 0, 2.5),
  },
]
