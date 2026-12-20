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
| `highsSolver.ts` | The stage 1 solver: the integer linear programme, solved exactly by HiGHS |
| `fixtures.ts` | Hand-built inputs with hand-computed optimal plans, the arithmetic beside each |
| `arbitraries.ts` | fast-check generators of feasible inputs |
| `benchmarkInput.ts` | The seeded 30 players x 15 games input the performance test solves |
| `solverContract.ts` | The fixture and property tests every stage 1 solver must pass |

Stage 2 (seating Maybes) and the softened re-run when no plan exists are not built yet.

## Loading HiGHS

HiGHS is about 4 MB of WebAssembly, and the spec loads it on the planning screen only. The solver is
not exported from the core entry (`@gameseater/core`); it has its own entry, `@gameseater/core/highs`,
for the app to reach with a dynamic `import()` from its Web Worker. Even that entry loads nothing on
import: the first solve loads `highs` with a dynamic `import()` and keeps the runtime for later solves
(a failed load is not kept, so the next solve tries again). The package's loader fetches `highs.wasm`
from beside its own module, so the app's bundler has to emit it as an asset. `lazyLoad.test.ts`
checks that importing either entry does not load `highs`, and that the first solve does.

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

### As built

`highsSolver` (`highsSolver.ts`) builds the model with Yes players P and games G, both in tie-break
order, and solves it with HiGHS, the `highs` package (HiGHS compiled to WebAssembly):

| Columns | Count | Kind | Cost |
| --- | --- | --- | --- |
| x_pg: player p sits at game g | P·G | binary | r_pg if p ranked g, otherwise M |
| y_g: game g runs | G | binary | 0 |
| d_g: seats off n_g | G | continuous, ≥ 0 | λ |

The spec's u_pg is folded into x_pg: constraint 6 makes u_pg equal x_pg wherever p did not rank g,
so the seat simply costs M. A game nobody can teach, or whose minimum the Yes players cannot reach,
has y_g fixed at 0.

Rows, in the spec's numbering: (1) Σ_g x_pg = 1 for every Yes player; (2) x_pg ≤ y_g for every pair,
which the maximum row implies but which tightens the relaxation; (3) Σ_{p ∈ T_g} x_pg ≥ y_g; (4)
Σ_p x_pg ≥ min_g y_g and Σ_p x_pg ≤ max_g y_g; (5) d_g ≥ Σ_p x_pg − n_g y_g and d_g ≥ n_g y_g −
Σ_p x_pg. For 30 players and 15 games that is 480 columns and 555 rows. HiGHS runs with no relative
gap (`mip_rel_gap` 0), so the total it reports is the proven optimum, not one within 0.01% of it.
The plan's score is then recomputed from the seating with `scoreSeating`, so it never carries the
solver's floating-point noise.

With no Yes players the plan is empty, and with Yes players but no games it is infeasible; both are
decided without loading HiGHS.

### Choosing the tie-break plan

The first solve gives the optimal total z*. The model then gets a row holding its objective at z*
(within 1e-7 of z*, relative, which only absorbs floating-point noise), and the costs are replaced by
tie-break costs. Players are taken in id order, k at a time. In a pass, player q of the block costs
g · G^(last − q) for sitting at the game in position g, so the cheapest plan has the
lexicographically smallest list of the block's positions: they are the digits of a base-G number.
The block is fixed where the pass put it, and the next block goes. k is the largest number with
G^k at most a million, so every tie-break objective is an integer far inside what HiGHS holds
exactly: 5 players a pass for 15 games, 6 passes at most for 30 players.

Two shortcuts keep the passes cheap: a block already all at the earliest game needs no pass, and
each pass starts from the previous plan (a HiGHS MIP start), which still meets every constraint.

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

The oracle and the HiGHS solver both pass the contract. The HiGHS solver runs it twice: as shipped,
on inputs of up to 16 Yes players, and capped at two players per tie-break pass, on inputs the oracle
can check, so the passes cross many block boundaries.

## Performance

The spec's target is 30 players and 15 games solved in under 2 s on a mid-range phone.
`highsSolver.perf.test.ts` solves `benchmarkInput(seed)` for seeds 1 to 5 and fails if any one takes
2 s or more in Node; it records the times as a test annotation (the verbose reporter prints it, and CI
shows it as a notice). The input is generated from the seed with mulberry32: 30 Yes players planted at
8 tables (six of 4, two of 3), each with a teacher, plus 7 decoy games; every player ranks 5 to 15
games in random order and can teach about a quarter of them; preferred counts are 3 to 5 with bounds
one either side; creation times fall in a small range.

Measured in Node 24 on a desktop (WSL2): the first solve, which loads and compiles the WebAssembly,
about 0.5 s; each later solve 150 to 350 ms, of which the first (optimal total) solve is 20 to 210 ms
and the tie-break passes the rest. On the phone it is not yet measured.

## Known limits

The spec's known limits (fairness, rank lists of different lengths, one table per game, one session per
night) hold. The risk table also names weights Q and a Maybe weight; neither is defined yet, so neither
is in `Weights`.
