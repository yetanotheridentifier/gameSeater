# Optimiser

The table optimiser lives in `packages/core/src/optimiser/`. The model it implements is specified in
[requirements.md, "Table optimiser"](requirements.md#table-optimiser); this file records the model as
built, the readings taken where the spec leaves a detail open, and how it is tested.

## What exists

| File | Contents |
| --- | --- |
| `types.ts` | Input (`OptimiserInput`: players, games, weights), output (`Plan`, `Score`, `Stage1Result`, `MaybePlan`, `Warning`, `TwoStageResult`), `DEFAULT_WEIGHTS` and the `Stage1Solver` and `Stage2Solver` interfaces |
| `schema.ts` | The Zod schema of the input with its caps (`OPTIMISER_LIMITS`), and `parseOptimiserInputJson` |
| `score.ts` | The objective for a given seating (`scoreSeating`) and the tie-break order of games and players |
| `softening.ts` | The softened re-solve's penalties (`softPenalties`) and how far a seating breaks the softened rules (`seatingViolations`) |
| `warnings.ts` | `planWarnings`: the warnings for any plan and Maybe seating; `blocksPublishing` |
| `twoStage.ts` | `solveTwoStage`: stage 1, then stage 2 over its plan, then the warnings, with any pair of solvers |
| `bruteForce.ts` | The brute-force reference solvers for stages 1 and 2, the oracles the real solvers are tested against |
| `../plans.ts` | The optimiser's input from a night's responses and games (`planInput`), its answer as one list of tables (`planTablesOf`), and any plan re-scored and re-checked (`assessPlan`) |
| `highsSolver.ts` | The stage 1 and stage 2 solvers: integer linear programmes, solved exactly by HiGHS |
| `fixtures.ts`, `stage2Fixtures.ts`, `warningFixtures.ts` | Hand-built inputs with hand-computed optimal plans, Maybe seatings and warnings, the arithmetic beside each |
| `arbitraries.ts` | fast-check generators: feasible inputs with a planted seating, and unplanted inputs the hard rules often have no plan for |
| `benchmarkInput.ts` | The seeded 30 players x 15 games input, plus 8 Maybes, that the performance test solves and the dev page loads |
| `solverContract.ts`, `stage2Contract.ts`, `softenedContract.ts` | The fixture and property tests every stage 1 solver, every stage 2 solver and every pair must pass |

The core entry (`@gameseater/core`) exports the types, `solveTwoStage`, `planWarnings`,
`blocksPublishing`, the schema and `benchmarkInput`; the solvers have their own entry (below).

## Loading HiGHS

HiGHS is about 4 MB of WebAssembly (1.4 MB compressed), and the spec loads it on the planning screen only.
The app solves in a Web Worker (`app/src/tables/solver.worker.ts`), started by the first plan
(`solveClient.ts`) and kept for later ones; if it fails, the next plan starts a new one. The service worker
does not store HiGHS or that worker ahead (`globIgnores` in `app/vite.config.ts`), so a player who never
plans never downloads them. `scripts/build.test.ts` and `e2e/tables.spec.ts` check this. Neither
solver is exported from the core entry (`@gameseater/core`); both have their own entry,
`@gameseater/core/highs` (`highsSolver` and `highsStage2Solver`), for the app to reach with a dynamic
`import()` from its Web Worker. Even that entry loads nothing on import: the first solve of either
stage loads `highs` with a dynamic `import()` and keeps the runtime for later solves (a failed load is
not kept, so the next solve tries again). A stage 2 solve with no Maybe who has a seat to take
decides that without loading HiGHS. The package's loader fetches `highs.wasm`
from beside its own module, so the app's bundler has to emit it as an asset. `lazyLoad.test.ts`
checks that importing either entry does not load `highs`, that the first solve does, and that stage 2
loads it only when there is a Maybe to seat.

## Input

- **Players**: id, attendance (`yes` or `maybe`; "No" players are left out) and the ranked list: game
  id, rank (1 = most wanted, no gaps) and "Can teach". A game missing from the list is unranked.
- **Games**: id, creation time, preferred count n_g and bounds min_g and max_g. The bounds arrive
  resolved: the suggestion's defaults (preferred − 1 and + 1, never below 2) are applied before the
  optimiser sees them.
- **Weights**: λ (`deviation`) and M (`unranked`). Optional; the defaults are λ = 1.5 and M = 100.

`optimiserInputSchema` checks an input from outside before it is solved: ids of 1 to 64 letters,
digits, `-` or `_`, unique among players and among games; at most 60 players and 30 games (the
spec's cap on suggestions); counts whole numbers from 2 to 30 with min ≤ preferred ≤ max; each rank
list 1 to n with no gaps or repeats, naming only games in the input, each once; weights from 0 to
1,000; no unknown fields. `parseOptimiserInputJson` refuses text over 100,000 characters before
parsing it. The player cap is the optimiser's own; the API's caps come with its schemas.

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
Its presolve runs without the "parallel rows and columns" rule (`presolve_rule_off`, bit 13): with
that rule, HiGHS has been seen to call a first solve optimal at a total 1 above a plan that meets
every rule (a six-player regression test pins it). Of the presolve rules, turning off that one alone
fixes it; presolve off altogether does too, but the 30-player benchmark's slowest stage 1 goes from
about 0.3 s to 1.3 s, where without the one rule it takes about 0.45 s.
The plan's score is then recomputed from the seating with `scoreSeating`, so it never carries the
solver's floating-point noise.

With no Yes players the plan is empty, and with Yes players but no games the result is `no-games`, the
one input with no plan at all; both are decided without loading HiGHS. When the model has no
solution, stage 1 solves again softened (below).

### Choosing the tie-break plan

The first solve gives the optimal total z*. The model then gets a row holding its objective at z*
(within 1e-7 of z*, relative, which only absorbs floating-point noise), and the costs are replaced by
tie-break costs. Players are taken in id order, k at a time. In a pass, player q of the block costs
g · G^(last − q) for sitting at the game in position g, so the cheapest plan has the
lexicographically smallest list of the block's positions: they are the digits of a base-G number.
The block is fixed where the pass put it, and the next block goes. k is the largest number with
G^k at most a million, so every tie-break objective is an integer far inside what HiGHS holds
exactly: 5 players a pass for 15 games, 6 passes at most for 30 players.

A block already all at the earliest game needs no pass. Two HiGHS behaviours, each pinned by a
regression test against the oracle, shape the passes:

- The passes run with presolve off (the first solve keeps it, less the rule above): with presolve,
  HiGHS has been seen to call a pass optimal at a worse objective than a feasible plan reaches. With
  presolve on, about one
  generated input in 1,500 got a plan other than the oracle's.
- Each pass starts from the previous plan (a HiGHS MIP start), which still meets every row. With
  presolve on, HiGHS has been seen to report the pass's better objective but hand back the start as
  its solution, so after every solve the solution read back must have the objective HiGHS reports.
  If a pass's does not, the pass runs again without the start; the first solve throws instead.

With both, 16,000 generated inputs matched the oracle exactly (as shipped, and at two players a
pass), and the guard's re-run was never needed.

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

## When no plan exists

If no seating meets constraints 3 (a Yes teacher at every running table) and 4 (min and max, the
minimum met by Yes players alone), stage 1 solves again with both softened under penalties, so the
organiser always gets a plan. Only those two rules soften: every Yes player still sits exactly once,
only at a running game. An unranked seat is never a reason to soften; it already has its price, M.

The softened model adds three columns per game, continuous and ≥ 0, each costing its penalty:

| Column | Row it relaxes | Cost |
| --- | --- | --- |
| t_g ≤ 1: table g runs without a teacher | Σ_{p ∈ T_g} x_pg + t_g ≥ y_g | T per table |
| s_g: seats short of min_g | Σ_p x_pg + s_g ≥ min_g y_g | S per seat |
| e_g: seats over max_g | Σ_p x_pg − e_g ≤ max_g y_g | S per seat |

and lets every game run (y_g is not fixed at 0 for a game nobody can teach). The tie-break passes run
over it as over the hard model.

The penalties make the softened objective lexicographic: first the fewest seats outside a table's
range, then the fewest tables without a teacher, then the spec objective, then the tie-break. With B
an upper bound on the spec objective of any seating (each player's seat costs at most the larger of M
and the largest rank they gave; the deviation is at most P + Σ n_g), T = ⌊B⌋ + 1 and S = (G + 1) · T.
So one table fewer without a teacher outweighs any change in the objective, M seats included: T is
above M times the number of players. And one seat fewer outside a range outweighs every teacher
penalty there could be (at most G) plus the objective. For the benchmark's size, T is about 3,100 and
S about 50,000. Both are integers, so totals stay exact.

`Plan.score` stays the spec objective; the penalties are not in it. The rules a plan breaks are its
warnings.

### Readings

- **Size before teacher.** A table outside its range blocks publishing (FR-TP-4) and a table with no
  teacher does not, so the softened plan keeps tables in range if any plan can, and gives up teachers
  first.
- **Teacher before M.** The hard model already prefers any number of unranked seats to a table with no
  teacher (the teacher rule is hard, M is a cost), so the softened model keeps that order. A plan
  with two players at a game they did not rank beats a plan with a table nobody can teach.
- **Seats, not tables.** The size penalty counts seats out of range, so a table one short is better
  than a table three short.
- **Softened only when needed.** Stage 1 tries the hard model first. Because the penalties dominate,
  softening an input that has a hard plan would give that plan anyway; trying the hard model first
  keeps the common case on the smaller model.

## Warnings

`planWarnings(input, plan, maybes)` lists every rule a plan and its Maybe seating break, and
`solveTwoStage` returns them with the plan. It takes any plan, so the plan screen re-checks a plan
edited by hand (FR-TP-4). A warning exists exactly when the plan breaks its rule; the types are
the spec's (FR-TP-3), and one more that only a plan edited by hand can have, a Yes player with no seat.
Order: off-count, then no teacher, then unranked seats (each in tie-break game order), then Yes players
with no seat, then unseated Maybes.

| Warning | Fields | Rule | Blocks publishing | Where the designs show it |
| --- | --- | --- | --- | --- |
| `off-count`, `below-min` | gameId, confirmed, min | Yes players at a running table below min_g (Maybes do not count) | Yes | PlanWarning: on the table card, "Only 1 confirmed player, min 2"; a banner, "2 tables are outside their player range. Fix them to publish."; MovePlayer: "Leaves Cascadia with 2 players" |
| `off-count`, `above-max` | gameId, seated, max | Everyone at a running table above max_g | Yes | PlanWarning: "5 players, max 4" on the card; MovePlayer: "table goes to 5 (max 4)" |
| `no-teacher` | gameId | No Yes player at the table ranked the game and can teach it | No | PlanNoTeacher: "No teacher" on the card, banner "Cascadia has no teacher. You can publish; players will see this."; MemberNoTeacher: "No teacher: someone will need to learn the rules first"; the spec's example: "Table 3 has no teacher" |
| `unranked-seat` | gameId, playerId | A player seated at a game they did not rank | No | Not drawn in the designs; the spec names it ("unranked seat"). The plan screen shows "Not ranked" in the warning colour in place of the pick |
| `yes-unseated` | playerId | A Yes player with no seat, after a move by hand | No | Listed under "Not seated", with no Maybe mark |
| `maybe-unseated` | playerId | A Maybe with no seat | No | Plan screens: a "Not seated" group listing the Maybe, "No running game they ranked has a free seat. Tap to place them."; the spec: "unseated, if coming" |

The plan screen's words are in `app/src/tables/planText.ts`; the dev page shows each warning as one line
(`app/src/dev/warningText.ts`).

A softened plan can leave a table over its maximum; stage 2 gives such a table no room (never
negative room), so no Maybe joins it.

## Stage 2 model

With stage 1's plan fixed, stage 2 seats Maybes. A Maybe may sit only at a game that runs in stage 1
and that they ranked, and a table takes Maybes only up to its maximum, counting the Yes players
already there: room_g = max_g − (Yes players at g), and 0 at a game that does not run. Among the
seatings that allow, stage 2 seats as many Maybes as possible, then has the least Maybe rank sum, then
follows the tie-break rule. A Maybe left without a seat is listed as unseated ("unseated, if coming").

`solveTwoStage(input, stage1Solver, stage2Solver)` runs both. Stage 1 sees the whole input and leaves
the Maybes out itself, so its plan and score are the same with or without them, and stage 2 never
moves a Yes player: it only reads stage 1's plan. `MaybePlan` reports the tables that seat Maybes
(running games only, Maybe ids sorted), the unseated Maybes sorted by id, and their rank sum.
`Plan.score` remains stage 1's score.

### As built

`highsStage2Solver` (`highsSolver.ts`) has one row of columns per Maybe, in id order, with W = G + 1
positions each: positions 0 to G − 1 are the games in tie-break order, and position G is "unseated".

| Columns | Count | Kind | Cost |
| --- | --- | --- | --- |
| x_mw: Maybe m takes position w | n·(G + 1) | binary | r_mg at a game, U for unseated |

x_mg is fixed at 0 unless game g runs, has room and m ranked it. Rows: Σ_w x_mw = 1 for every Maybe,
and Σ_m x_mg ≤ room_g for every game. With n Maybes and R the largest rank among their choices,
U = n · R + 1: one more Maybe seated saves at least U, while all n seats together cost at most n · R,
so the cheapest seating seats the most Maybes and, among those, has the least rank sum. The model is
never infeasible (everyone unseated meets every row), and when no Maybe has a seat to take the result
is decided without HiGHS.

The tie-break passes are stage 1's, over the W = G + 1 positions, with "unseated" the last position.
For 15 games a pass fixes up to 4 Maybes (16^4 = 65,536; 16^5 is over a million).

### Readings of the spec

- **Seat as many Maybes as possible first.** "Seat each Maybe ... minimising their rank sum" cannot
  mean the rank sum alone, which seating nobody would minimise. "A Maybe with no valid seat is
  listed" says a Maybe goes unseated only when there is no seat for them, so seating more Maybes
  comes first. A Maybe is never left out to give another a better rank.
- **A Maybe sits only at a game they ranked.** There is no unranked seat (and so no M) in stage 2:
  the spec's choice is "a running game they ranked".
- **Stage 2's objective is the Maybe rank sum alone.** Constraint 5 counts everyone seated in a
  table's deviation, but the stage 2 rule names only the rank sum, and stage 1's deviation is fixed.
  Seating a Maybe can take a table further from (or closer to) its preferred count; stage 2 neither
  optimises nor reports that. A table's size with its Maybes can be read from the two plans.
- **Minimums need nothing from Maybes**: stage 1 meets every min_g with Yes players alone
  (FR-TP-5), so stage 2 only checks maximums, and a Maybe teacher does not count (stage 1 already
  has a Yes teacher at every running table).
- **No Maybe weight.** Two stages already make a Maybe's choices count for less (FR-RP-1): they can
  never move a Yes player. The spec names a Maybe weight in its risk table but does not define it,
  so there is none.

## Tie-break

Equally good plans are common (identical players, symmetric games), so the plan returned among them is
fixed by rule, following the spec's "by suggestion creation time, then player id":

1. Order games by creation time, earliest first, then by game id.
2. Order Yes players by id.
3. Write a seating as the list of each player's game position in that order. Among optimal seatings,
   the lexicographically smallest list wins: the player with the smallest id gets the earliest-created
   game any optimal plan allows them, then the next player, and so on.
4. Stage 2 does the same for Maybes: Maybes by id, each one's position the game's tie-break position,
   with "unseated" after every game. Among optimal Maybe seatings the lexicographically smallest wins:
   the Maybe with the smallest id gets the earliest-created game any optimal seating allows them, and
   of two Maybes who could take the last seat at a table, the one with the smaller id gets it.

Ids compare by code unit, not locale, so the result does not depend on the runtime. Two totals within
1e-9 of each other are equal. The plan does not depend on the order the input lists players, games or
rankings in.

## The brute-force oracle

`bruteForceStage1` enumerates every seating of up to 8 Yes players (it refuses more) in tie-break
order, keeps those that meet the hard constraints and returns the first with the lowest total. It skips
only branches that cannot matter: one that overfills a table; one whose seat costs so far, plus each
remaining player's cheapest seat, already reach the best total found; and one that can no longer meet
the hard rules, because a table is short of its minimum by more players than are left, or has no
teacher and nobody left can teach its game. Its own tests check that no feasible seating scores better,
that none as good comes earlier in tie-break order, and that on up to 6 Yes players it gives the same
plan as a plain enumeration of every seating with no shortcuts. When no seating meets the hard rules,
it enumerates every seating again and compares the seats outside a range, the tables without a
teacher and the total in that order directly, not through the penalties, so comparing HiGHS with it
checks the penalties are large enough. Its tests check that no seating breaks the rules less, and
none as good comes earlier.

`bruteForceStage2` enumerates every seating of up to 6 Maybes (it refuses more) over a stage 1 plan:
each Maybe, in id order, at each running game they ranked that still has room, in tie-break order,
then unseated. Only a strictly better seating (more seated, or as many with a lower rank sum)
replaces the best, so the first of the best wins. Its tests check that no valid seating seats more
or ranks better, that none as good comes earlier in tie-break order, and that every stage 2 fixture's
stage 1 plan is the stage 1 oracle's.

## Tests

`solverContract` runs the same fixtures and properties against any `Stage1Solver`:

- every fixture's plan and score;
- the plan and score unchanged by adding Maybes;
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

`stage2Contract` does the same for a `Stage2Solver`, running both stages through `solveTwoStage`:

- every stage 2 fixture's Maybe seating;
- stage 1's plan and score are what stage 1 gives with the Maybes left out;
- every Maybe seated once or listed as unseated, and no Yes player in the Maybe seating;
- a Maybe only at a running game they ranked;
- no table over its maximum, counting Yes and Maybe players;
- an unseated Maybe has no valid seat: every running game they ranked is full;
- the reported rank sum equals the Maybes' ranks at their seats;
- the same seating whatever order the input lists things in;
- on inputs of 8 or fewer Yes players and 6 or fewer Maybes, the same seating as the oracle over the
  oracle's stage 1 plan: never fewer seated or a worse rank sum.

The brute-force pair runs it on inputs of up to 6 Maybes; HiGHS runs it as shipped on inputs of up to
16 Yes players and 8 Maybes, and capped at two Maybes per tie-break pass on inputs the oracle can
check.

`softenedContract` runs a pair of solvers through `solveTwoStage` on unplanted inputs (random bounds,
rankings and teachers, so many have no plan under the hard rules):

- every warning fixture's plan, Maybe seating and warnings;
- a plan is always returned, with every Yes player seated exactly once and every Maybe seated or
  unseated;
- a warning exists exactly when the plan breaks its rule, checked against the rules worked out
  separately in the test;
- a Maybe never takes a seat a table does not have;
- the same result whatever order the input lists things in;
- on inputs of up to 6 Yes players, 4 games and 3 Maybes, the same plan, Maybe seating and warnings
  as the brute-force pair.

HiGHS runs it as shipped on inputs of up to 12 Yes players and 5 games, and capped at two players a
tie-break pass.

## Performance

The spec's target is 30 players and 15 games solved in under 2 s on a mid-range phone.
`highsSolver.perf.test.ts` solves both stages of `benchmarkInput(seed)` for seeds 1 to 5 and fails if
the two stages together take 2 s or more on any seed in Node, or if stage 2 seats nobody; it records the
times as a test annotation (the verbose reporter prints it, and CI shows it as a notice). The input is
generated from the seed with mulberry32: 30 Yes players planted at 8 tables (six of 4, two of 3), each
with a teacher, plus 7 decoy games; every player ranks 5 to 15 games in random order and can teach
about a quarter of them; preferred counts are 3 to 5 with bounds one either side; creation times fall
in a small range. 8 Maybes follow, each ranking 3 to 8 games; they are drawn after the Yes players, so
the stage 1 input does not depend on them.

Measured in Node 24 on a desktop (WSL2): the first solve, which loads and compiles the WebAssembly,
about 0.5 s; each later stage 1 solve (the optimal total solve and the tie-break passes) 90 to 460 ms;
each stage 2 solve 6 to 13 ms. On the phone it is not yet measured: the dev page (docs/operations.md)
times the same solve in the browser.

## Known limits

The spec's known limits (fairness, rank lists of different lengths, one table per game, one session per
night) hold. The risk table also names weights Q and a Maybe weight; neither is defined yet, so neither
is in `Weights` (stage 2 needs no weight: see its readings).
