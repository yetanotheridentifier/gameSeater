# Optimiser

The table optimiser lives in `packages/core/src/optimiser/`. The model it implements is specified in
[requirements.md, "Table optimiser"](requirements.md#table-optimiser); this file records the model as
built, the readings taken where the spec leaves a detail open, and how it is tested.

## What exists

| File | Contents |
| --- | --- |
| `types.ts` | Input (`OptimiserInput`: players, games, weights), output (`Plan`, `Score`, `Stage1Result`), `DEFAULT_WEIGHTS` and the `Stage1Solver` interface |
| `score.ts` | The objective for a given seating (`scoreSeating`) and the tie-break order of games and players |
| `bruteForce.ts` | The brute-force reference solver for stage 1, the oracle the real solver is tested against |
| `highsSolver.ts` | The HiGHS stage 1 solver. Not built yet: it rejects every call |
| `fixtures.ts` | Hand-built inputs with hand-computed optimal plans, the arithmetic beside each |
| `arbitraries.ts` | fast-check generators of feasible inputs |
| `solverContract.ts` | The fixture and property tests every stage 1 solver must pass |

Stage 2 (seating Maybes) and the softened re-run when no plan exists are not built yet.

## Input

- **Players**: id, attendance (`yes` or `maybe`; "No" players are left out) and the ranked list: game
  id, rank (1 = most wanted, no gaps) and "Can teach". A game missing from the list is unranked.
- **Games**: id, creation time, preferred count n_g and bounds min_g and max_g. The bounds arrive
  resolved: the suggestion's defaults (preferred − 1 and + 1, never below 2) are applied before the
  optimiser sees them.
- **Weights**: λ (`deviation`) and M (`unranked`). Optional; the defaults are λ = 1.5 and M = 100.

## Stage 1 model

Yes players only. The objective is

    Σ r_pg x_pg  +  λ Σ d_g  +  M Σ u_pg

subject to: every Yes player sits once; only running games have players; every running table has a
Yes player who ranked its game and can teach it; every running table has at least min_g and at most
max_g players; d_g is the distance of a running table from n_g; a seat at an unranked game is a u seat.

`Score` reports the three terms (rank sum, total deviation, unranked seats) and the weighted total.

### Readings of the spec

These are the readings the fixtures and the oracle pin. Each is the one most consistent with the spec;
a change to any of them changes expected scores.

- **An unranked seat costs M and nothing else.** r_pg has no value for an unranked game, so it adds
  nothing to the rank sum; constraint 6 forces u_pg = 1, which adds M.
- **Stage 1 deviation counts Yes players only.** Constraint 5 counts everyone seated, and stage 1
  leaves Maybes out, so in stage 1 "everyone seated" is the Yes players.
- **A game runs exactly when someone sits at it.** A running game needs a teacher and at least min_g
  (at least 2) players, so a running game with nobody at it is infeasible, and a game nobody sits at
  costs nothing (d_g = 0).
- **A teacher must be a Yes player** (T_g, FR-TP-5): a Maybe who can teach does not count.
- **No plan is reported as infeasible** for now. The softened re-run with warnings is a later step.

## Tie-break

Equally good plans are common (identical players, symmetric games), so the plan returned among them is
fixed by rule, following the spec's "by suggestion creation time, then player id":

1. Order games by creation time, earliest first, then by game id.
2. Order Yes players by id.
3. Write a seating as the list of each player's game position in that order. Among optimal seatings,
   the lexicographically smallest list wins: the player with the smallest id gets the earliest-created
   game any optimal plan allows them, then the next player, and so on.

Ids compare by code unit, not locale, so the result does not depend on the runtime. Two totals within
1e-9 of each other are equal. The plan does not depend on the order the input lists players, games or
rankings in.

## The brute-force oracle

`bruteForceStage1` enumerates every seating of up to 8 Yes players (it refuses more) in tie-break
order, keeps those that meet the hard constraints and returns the first with the lowest total. It skips
only branches that cannot matter: one that overfills a table, and one whose seat costs so far already
reach the best total found. Its own tests check that no feasible seating scores better and that none
as good comes earlier in tie-break order.

## Tests

`solverContract` runs the same fixtures and properties against any `Stage1Solver`:

- every fixture's plan and score;
- every Yes player seated exactly once, and no Maybe in stage 1;
- a Yes teacher who ranked the game at every running table;
- every running table's minimum met by Yes players alone, and its maximum respected;
- the reported score equals the objective recomputed from the plan;
- the same plan whatever order the input lists things in;
- for 8 or fewer Yes players, the same result as the oracle: never a worse total, and the same plan.

Generated inputs are feasible by construction: the generator plants a seating (tables of 2 to 4, each
with a teacher and bounds that admit it) and lays decoy games, random rankings and Maybes over it.

The oracle passes the contract as ordinary tests. The HiGHS solver runs it with every test marked
expected-fail while it is a stub; the same bodies pass against the oracle, so those failures come from
the stub. Building the solver means turning `expectFail` off in `highsSolver.test.ts`.

## Known limits

The spec's known limits (fairness, rank lists of different lengths, one table per game, one session per
night) hold. The risk table also names weights Q and a Maybe weight; neither is defined yet, so neither
is in `Weights`.
