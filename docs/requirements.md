# gameSeater: requirements and architecture

Exported from claude.ai on 20 Dec 2026.

## Summary

gameSeater is a free-to-run PWA that turns game suggestions and ranked preferences into proposed tables for a game night. Players identify themselves locally by the name the group knows them by. Anyone can propose a night; attendees suggest games, rank them and say what they can teach. The organiser runs an optimiser that seats everyone at a game with a willing teacher, near its preferred player count, at the lowest total rank, then exports the plan as text.

Recommended stack: the dmgCtrl front end (React, TypeScript, Vite, vite-plugin-pwa) on Cloudflare Pages, with one Cloudflare Worker and a Cloudflare D1 database for shared data. InfluxDB stays optional, for analytics only (see Architecture).

The app is called gameSeater and is served at gameseater.pages.dev. The code and work tracking live in a new GitHub repo and project of the same name, separate from dmgCtrl.

## Functional requirements

IDs follow FR-\<area>-\<n> so each can become a GitHub issue and a test suite. MVP = must ship before the first user test.

### Player identity (ID)

| ID | Requirement | MVP |
| --- | --- | --- |
| FR-ID-1 | On first launch, ask for a display name: first name plus initial, or a “known as” (2–24 characters). No email, password or username. | Yes |
| FR-ID-2 | Generate a player UUID and a random device secret on the device; store both locally and register the player with the server. Only the display name is ever shown to others. | Yes |
| FR-ID-3 | Warn, but allow, if the display name matches an existing player on an upcoming night (“There’s already a Sam K — is that you?”). | Yes |
| FR-ID-4 | Let the player rename themselves; the change shows everywhere. | Yes |
| FR-ID-5 | Transfer identity to a new device by a one-time link or code shown on the old device. | No |

### Groups (GR)

Both groups share one app, but every night belongs to a group, and only members can see it. This is the main security boundary (see Security).

| ID | Requirement | MVP |
| --- | --- | --- |
| FR-GR-1 | Any player can create a group with a name, using a single-use group-creation code issued by the app owner (Jim); they become its admin. Codes are stored hashed and marked used on redemption. | Yes |
| FR-GR-2 | Any member can share the invite link, which holds a random join code. Opening it, with a display name set, adds the player to the group. | Yes |
| FR-GR-3 | A player can belong to several groups; the night list merges their groups’ nights, labelled by group. | Yes |
| FR-GR-4 | The admin can rotate the join code (old links stop working), remove a member, and make another member admin. Removal is not a ban: a removed member can rejoin with a valid invite link, so to keep someone out the admin removes them and rotates the link. | Yes |
| FR-GR-5 | A player can leave a group. | Yes |
| FR-GR-6 | Admin can open a single night to another group. | No |

### Game nights (GN)

| ID | Requirement | MVP |
| --- | --- | --- |
| FR-GN-1 | Any group member can create a night for that group, with date, start time, time zone and location. The time zone starts as the phone’s and the organiser can change it, for example when away from home (NFR-12). | Yes |
| FR-GN-2 | Location is free text with type-ahead suggestions from locations used on the group’s previous nights. A hint advises a venue name or “Jim’s” rather than a full home address. | Yes |
| FR-GN-3 | On save, the night is published to all members of its group; no notifications are sent. Its UUID is never shown in the UI. | Yes |
| FR-GN-4 | Only the organiser (the creating player) or a group admin can edit or cancel the night. Cancelled nights show as cancelled, not deleted. | Yes |
| FR-GN-5 | The night list shows upcoming nights only, soonest first; past nights move to a History view. | Yes |
| FR-GN-6 | A “Share” action copies a deep link to the night. The link works only for group members; others are offered the group’s invite flow, which needs a valid join code. | Yes |
| FR-GN-7 | Optional notes field (e.g. “bring snacks”, end time). | No |

### Date polls (DP)

A night can be created before anyone knows when it is. The group answers a short list of date options in the app, and the organiser picks one, so the date is agreed with the same link and in the same place as the rest of the night.

| ID | Requirement | MVP |
| --- | --- | --- |
| FR-DP-1 | Creating a night offers “Set a date” (FR-GN-1) or “Find a date”. Find a date takes 2 to 8 options, each a date and start time in 24-hour time in the night’s time zone, chosen as in FR-GN-1 (NFR-12), stored in UTC with that time zone (NFR-8); no two options of a night share a start time, and each is in the future when added. Location is optional until the date is picked. | No |
| FR-DP-2 | Each member answers each option Yes, Maybe or No, with the same controls and visuals as attendance (FR-RP-1), and may mark one option “Best for me”, which needs a Yes or Maybe on that option. Dates are not ranked. An option a member has not answered counts as unanswered. Answers can change until the date is picked. | No |
| FR-DP-3 | While the date is open, a member suggests games (FR-GS-1 to 3) only once they have said Yes to at least one option, and ranks games and says what they can teach (FR-RP-2 to 4) only once they have said Yes or Maybe to at least one; a member whose answers are all No, or who has not answered, can do neither. A suggester edits and withdraws their own games as on a normal night (FR-GS-4), and a game stays if its suggester later changes away from Yes. A ranking kept by a member who changes to No everywhere counts for nothing until they change back. Attendance (FR-RP-1) waits for the date. | No |
| FR-DP-4 | Every member sees, per option, how many answered Yes and Maybe and how many marked it Best for me, as counts without names. An option is marked “Enough” when its Yes count is at least the smallest min players among the games suggested by the members who said Yes to that option; when none of them has suggested a game, the option is not marked. | No |
| FR-DP-5 | The organiser or a group admin can add and remove options until the date is picked, keeping 2 to 8. An option’s date and time cannot be changed, only removed and added again, except by moving the poll to another time zone: every option then keeps its date and start time as entered, read in the new zone, with its answers, Best for me and I can host ticks; the move is refused if an option would then be in the past or two would share a start time. Removing an option drops its answers, including any Best for me mark on it. | No |
| FR-DP-6 | The organiser or a group admin picks one option that is still in the future, giving a location if the night has none. The night becomes a normal open night at that date and time: each member’s answer for that option becomes their attendance answer, which they can change (FR-RP-5), and members who did not answer it start unanswered. The rankings and Can teach ticks of members who did not answer it Yes or Maybe (those left unanswered, and those who said No) are cleared; the others keep theirs. The options and every answer are then deleted. A pick cannot be undone; the date is edited afterwards like any night’s (FR-GN-4). | No |
| FR-DP-7 | A night still finding a date cannot be locked or planned (FR-TP-1). The organiser or a group admin can cancel it, and it then behaves like any cancelled night (FR-GN-4). | No |
| FR-DP-8 | The night list shows a night finding a date under Upcoming, ordered by its earliest option still to come, with “Find a date” and its number of options in place of a date. Once every option has passed without a pick, it moves to Past, marked “No date picked”. | No |
| FR-DP-9 | Sharing works as for any night (FR-GN-6): the same link, with the group name as its title. The plan’s text export (FR-TP-6) needs a published plan, so it does not apply until a date is picked. | No |
| FR-DP-10 | When setting up a poll, the organiser can turn on “I can host” (off by default); the organiser or a group admin can turn it on or off by editing the poll until the date is picked. While it is on, each member can tick I can host per option, only beside a Yes or Maybe on that option; changing that option to No clears the tick, and turning the setting off clears every tick. Members see per option how many can host; the organiser and admins also see who. On Pick this date the chosen option’s hosts are listed, and choosing one fills the location with their name and ’s, such as “Jim’s” (the location hint style, FR-GN-2), which can still be edited; typing a venue still works, and a location is still needed to pick. Picking deletes the host ticks with the other answers (FR-DP-6). | No |

### Game suggestions (GS)

| ID | Requirement | MVP |
| --- | --- | --- |
| FR-GS-1 | Any group member picks an upcoming night (soonest first) and, once they have said Yes to it, suggests a game by name. A Maybe, a No or no answer cannot suggest. A game stays if its suggester later changes to Maybe or No, and they can still edit or withdraw it (FR-GS-4). | Yes |
| FR-GS-2 | The suggester sets min, preferred and max players. Preferred is required; min and max are optional and default to preferred − 1 and + 1 (never below 2). | Yes |
| FR-GS-3 | Duplicate names on the same night are blocked, matching case- and punctuation-insensitively, with a prompt to rank the existing one instead. | Yes |
| FR-GS-4 | The suggester can edit or withdraw a suggestion until the organiser locks the night. Until then, a group admin can also withdraw any suggestion, but not edit it. | Yes |
| FR-GS-5 | Autocomplete from BoardGameGeek, pre-filling min, max and best player counts and a thumbnail; the suggester can override them. | No |
| FR-GS-6 | The game name is free text with type-ahead suggestions from games suggested on the group’s nights, matching case-, punctuation- and accent-insensitively. Picking one fills in the name only. | Yes |

### Responses and preferences (RP)

| ID | Requirement | MVP |
| --- | --- | --- |
| FR-RP-1 | Each member sets attendance per night: Yes, Maybe or No. Choosing Maybe shows: “As a Maybe, you’re seated after everyone who said Yes.” | Yes |
| FR-RP-2 | Yes and Maybe players rank the games they would play: 1 = most wanted, then 2, 3 and so on, with no ties and no gaps. Unranked games mean “would rather not”. A No, or no answer, cannot rank or tick Can teach, and saving a No clears any ranking. | Yes |
| FR-RP-3 | Ranking is drag-to-order on mobile, with tap-to-add from the unranked list. | Yes |
| FR-RP-4 | Each ranked game has a “Can teach” checkbox, with the hint “Tick if you know the rules well enough to explain them”. | Yes |
| FR-RP-5 | Responses can change until the organiser locks the night. | Yes |
| FR-RP-6 | The night view shows attendees (Yes and Maybe separately) and, per game, how many ranked it and how many Yes players can teach it. Individual ranks are visible only to the player, the organiser and group admins. | Yes |

### Table planning (TP)

| ID | Requirement | MVP |
| --- | --- | --- |
| FR-TP-1 | The organiser or a group admin can lock responses, then generate a table plan. Unlocking is allowed. | Yes |
| FR-TP-2 | The optimiser seats every Yes player at exactly one table and each Maybe player at one table or none. Each table runs one game and seats at least one teacher who ranked it (see Table optimiser). | Yes |
| FR-TP-3 | The plan shows each table’s game, players, teacher, and each player’s rank for their game, marks Maybe players, and lists any warnings (no teacher, off-count table, unranked seat, Maybe left unseated). | Yes |
| FR-TP-4 | The organiser or a group admin can move a player between tables by hand; the plan re-scores live and re-checks the rules. A plan cannot be published while any table is outside its min or max player count. Other warnings (no teacher, unseated Maybe, unranked seat) allow publishing; a table with no teacher is shown as such to members and in the export. Changes after publishing stay a draft until one of them taps Publish changes. | Yes |
| FR-TP-5 | A table must reach its minimum count with Yes players alone, so a Maybe not turning up never leaves a game short. A teacher must also be a Yes player. | Yes |
| FR-TP-6 | Export the plan as plain text with one tap (copy to clipboard and the native share sheet). Maybe players are marked “(if coming)”. | Yes |
| FR-TP-7 | Publish the plan in the app: members see every table with their own highlighted, and night detail shows “Your table”. Once tables are published, a Yes or Maybe player with no seat reads “You don’t have a seat yet” on the night in place of “Your table”, and the shared text names players with no seat on a “Not seated” line (Yes players first, then Maybes). Individual ranks stay hidden. | Yes |

Example export:

```
Updated plan
Thursday Games · Thu 7 Jan, 19:00
The Dice Box

Table 1: Brass: Birmingham
Jim B (teaching), Sam K

Table 2: Cascadia
No teacher: someone will need to learn the rules first
Priya R, Dan W, Ellie M (if coming)

Not seated: Fran O (if coming)

Full plan: https://gameseater.pages.dev/n/00000000-0000-4000-8000-000000000201
```

“Updated plan” is the first line only when a changed plan is published over an earlier one. The “Not seated” line is left out when everyone has a seat.

## Non-functional requirements

| ID | Area | Requirement |
| --- | --- | --- |
| NFR-1 | Cost | £0 a month at expected load: two groups, about 40 players, a few nights a week. Every service must sit inside a free tier with headroom of at least 10×. |
| NFR-2 | Platform | Installable PWA; works on current iOS Safari, Android Chrome and desktop browsers. Mobile-first layout. |
| NFR-3 | Offline | App shell and last-fetched nights load offline, marked as possibly stale. Writes need a connection and say so clearly. |
| NFR-4 | Performance | Night list loads in under 1 s on 4G after first visit. Table plan for 30 players and 15 games solves in under 2 s on a mid-range phone. |
| NFR-5 | Privacy | Store only display names. No tracking cookies. Individual ranks visible only to their owner, the organiser and group admins. Players can delete themselves. |
| NFR-6 | Abuse | Server rate-limits writes per IP and per player, caps text lengths, and rejects edits without the right device secret. |
| NFR-7 | Integrity | Responses and plans are saved atomically; the last write wins per player and per night, with server timestamps. |
| NFR-8 | Time | Store start times as UTC with the creator’s IANA time zone; display in local time. |
| NFR-9 | Accessibility | WCAG 2.1 AA; drag-to-rank has a keyboard and button alternative (move up / move down). |
| NFR-10 | Maintainability | TDD throughout; one repo; CI runs all tests on every PR and blocks merge on failure. |
| NFR-11 | Portability | Business logic (validation, optimiser, export) is pure TypeScript shared by client and Worker, with no Cloudflare-specific code. |
| NFR-12 | Times | Times show in 24-hour format (19:00) in the night’s time zone, whoever is looking, in the app and in exported text; where the viewer is in another zone, the zone is named beside the time. Nights are stored in UTC. |

## Architecture

Keep the dmgCtrl shape, but swap InfluxDB for Cloudflare D1 as the shared store. InfluxDB is a time-series database: good for analytics events, a poor fit for nights, suggestions and rankings that are edited, joined and queried by key. D1 is SQLite behind a Worker, so it fits relational data and your existing Drizzle experience.

### Components

1. **PWA client** (Cloudflare Pages, for its security headers; GitHub Actions still builds and deploys): React + TypeScript + Vite + Tailwind + vite-plugin-pwa. Holds identity in localStorage, caches reads in IndexedDB (Dexie), runs the optimiser in a Web Worker.
2. **API Worker** (Cloudflare Workers free plan): a small REST API using Hono, with Zod validation shared with the client. It checks the device secret and applies rate limits.
3. **D1 database**: one database, with migrations in the repo, applied by Wrangler in CI.
4. **Shared package** (`/packages/core`): types, Zod schemas, the optimiser, scoring and text export. Pure TypeScript, tested once and used by both sides.
5. **Optional analytics**: reuse the dmgCtrl `analytics.ts` offline queue, pointing at the Worker. Keep InfluxDB only if you want Grafana dashboards of use.

Request flow: PWA → `fetch` to the Worker (CORS limited to the Pages origin) → D1. The optimiser never touches the server: the organiser’s client fetches the responses for the night, solves locally and saves the resulting plan.

### Free-tier fit

D1’s free plan allows 5 million rows read and 100,000 rows written a day, with 5 GB of storage ([D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [limits](https://developers.cloudflare.com/d1/platform/limits/)). A busy night is perhaps 40 players × 15 games × a few edits: under 5,000 writes. Since September 2026, queries fail once a daily limit is hit, until midnight UTC ([changelog](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)), so the Worker should return a friendly “try again later” message. That is very unlikely at this scale.

### Hosting options considered

| Option | Fit | Main drawback | Verdict |
| --- | --- | --- | --- |
| Cloudflare Pages + Worker + D1 | One vendor; full control of security headers; free \*.pages.dev subdomain | A step away from your GitHub Pages habit (the repo and Actions stay on GitHub) | **Recommended** |
| GitHub Pages + Worker + D1 | Same as dmgCtrl; relational; free | Cannot set response headers, so a weaker CSP and no framing protection | Fallback |
| GitHub Pages + Worker + InfluxDB | Reuses dmgCtrl as-is | Time-series store for CRUD data; awkward queries and edits | Not recommended |
| Supabase free | Postgres, auth and realtime built in | Free projects pause after a period of inactivity, which suits an occasional group badly | Not recommended |
| Firebase (Spark plan) | Realtime sync, offline built in | New stack; vendor lock-in for the data model | Viable if you want realtime |

### Identity and permissions

There is no login. On first launch the client creates a player UUID and a 128-bit random secret, sends the secret once, and the server stores only its hash. Every write carries `X-Player-Id` and `X-Player-Secret`. Access is decided by group membership and role: members see their group’s nights, the organiser manages their night, and a group admin can manage any night in the group. This stops strangers and casual misuse, not a determined insider, which is the right level for a hobby app. Details are in Security.

### Hiding the UUID

The UI never displays a night’s UUID. The share link (FR-GN-6) does carry it in the URL, because that is how the link finds the night; the UUID is not secret, only unshown. If URLs should look tidy, add a short random slug (e.g. `/n/k7f3q`) mapped to the UUID.

## Data model and API

Ten tables in D1. Every row below `players` hangs off a group, so one membership check guards all of it. IDs are random UUIDv4 created on the client, so writes are idempotent and retry-safe.

| Table | Key columns | Notes |
| --- | --- | --- |
| `players` | id, display\_name, secret\_hash, recovery\_hash, created\_at, deleted\_at | Soft delete keeps plans readable (“Former player”) |
| `groups` | id, name, join\_code\_hash, created\_by, created\_at | Join code stored hashed; rotating it replaces the hash |
| `memberships` | group\_id, player\_id, role (admin, member), joined\_at, removed\_at | Primary key (group\_id, player\_id) |
| `nights` | id, group\_id, organiser\_id, starts\_at\_utc, tz, location, notes, status (finding\_date, open, locked, cancelled), hosting, created\_at, updated\_at | Index on (group\_id, starts\_at\_utc). While the status is finding\_date, starts\_at\_utc is empty and location may be; every other status needs both. hosting is the poll’s I can host setting (FR-DP-10), off by default |
| `date_options` | id, night\_id, starts\_at\_utc, created\_at | 2 to 8 per night finding a date; unique (night\_id, starts\_at\_utc); all deleted when the date is picked |
| `date_answers` | option\_id, night\_id, player\_id, answer (yes, maybe, no), best, can\_host, updated\_at | Primary key (option\_id, player\_id); one row per member per option answered; unique (night\_id, player\_id) where best is set, so at most one Best for me per member per night; can\_host is I can host on that option, which, like best, needs a Yes or Maybe; deleted with its option |
| `suggestions` | id, night\_id, name, name\_key, preferred\_players, min\_players, max\_players, bgg\_id, suggested\_by, created\_at | Unique (night\_id, name\_key); name\_key = lower-case, punctuation stripped |
| `responses` | night\_id, player\_id, attendance (yes, maybe, no), updated\_at | Primary key (night\_id, player\_id) |
| `preferences` | night\_id, player\_id, suggestion\_id, rank, can\_teach | Primary key (night\_id, player\_id, suggestion\_id); replaced whole on each save |
| `plans` | id, night\_id, created\_by, plan\_json, score\_json, published, created\_at | Latest row = current plan; keeps history |

Location suggestions come from `SELECT DISTINCT location FROM nights` filtered by prefix, ordered by most recent use, capped at 10.

A night finding a date has no start time of its own, so the lists and the purge use its options instead: it sorts by its earliest option still to come, and it is purged 3 months after its latest option, as a night is 3 months after it starts.

### Endpoints

| Method and path | Who | Purpose |
| --- | --- | --- |
| `POST /players` | Anyone (Turnstile check) | Register id, name and secret hash |
| `PATCH /players/:id` | Self | Rename or delete |
| `POST /groups` | Any player (Turnstile check) | Create a group; caller becomes admin |
| `POST /groups/join` | Any player | Join with a code sent in the body |
| `PATCH /groups/:id` | Admin | Rename, rotate code, remove member, change admin |
| `GET /nights?from=now` | Member | Upcoming nights in the caller’s groups, with counts |
| `POST /groups/:id/nights` | Member | Create a night, with a start time or with 2 to 8 date options (Find a date) |
| `PATCH /nights/:id` | Organiser or admin | Edit, lock, unlock, cancel; lock is refused while finding a date; I can host on or off only while finding a date |
| `GET /nights/:id` | Member | Night, suggestions, attendee names, per-game rank and teacher counts; while finding a date, the options with their Yes, Maybe and Best for me counts and Enough marks, and the caller’s own answers; with I can host on, each option’s host count, and its hosts’ names for the organiser and admins only |
| `PUT /nights/:id/date-options` | Organiser or admin | Replace the options while finding a date: options kept keep their answers, removed ones lose them |
| `PUT /nights/:id/my-date-answers` | Member (self) | Own answer to every option, the Best for me mark and any I can host ticks, in one transaction, while finding a date |
| `POST /nights/:id/pick-date` | Organiser or admin | Pick an option, with a location if the night has none; turns answers into attendance in one transaction |
| `GET /nights/:id/responses` | Organiser or admin | Full preferences, for the optimiser |
| `POST /nights/:id/suggestions` | Member | Add a game |
| `PATCH /suggestions/:id` | Suggester; admin to withdraw only | Edit or withdraw |
| `PUT /nights/:id/my-response` | Member (self) | Attendance plus the full ranked list, in one transaction |
| `GET /nights/:id/my-response` | Member (self) | Own response |
| `POST /nights/:id/plans` | Organiser or admin | Save a plan; optionally publish |
| `GET /groups/:id/locations?q=` | Member | Type-ahead |
| `GET /groups/:id/games?q=` | Member | Type-ahead for game names |

The Worker validates every body with the shared Zod schemas: ranks must be 1..n with no gaps or duplicates, and every suggestion must belong to the night. Likewise every date option must belong to the night, and a night holds at most 8.

Cancelling a night finding a date uses `PATCH /nights/:id` as for any night. `PUT /nights/:id/my-response` takes the ranked list without attendance while the date is open.

## Table optimiser

Treat table planning as a small integer linear programme and solve it exactly in the browser with HiGHS compiled to WebAssembly (the `highs` npm package). At 30 players and 15 games that is about 450 binary variables, which typically solves in well under a second. An exact solver is easier to test than a heuristic: for a given input, the optimal score is a fixed fact.

### Inputs

- Y = Yes players; B = Maybe players
- G = suggested games, each with preferred count n\_g and bounds \[min\_g, max\_g\] (defaults: n\_g − 1 to n\_g + 1, never below 2)
- r\_pg = player p’s rank for game g; unranked = no value
- Maybes are seated in a second stage, after all Yes players (see Two-stage solve)
- T\_g = Yes players who ranked g and ticked “Can teach”

### Variables

- x\_pg = 1 if player p sits at game g
- y\_g = 1 if game g runs
- d\_g = how far table g is from its preferred count
- u\_pg = 1 if p is seated at a game they did not rank (a fallback, heavily penalised)

### Objective

```latex
\min \sum_{p,g} r_{pg}\,x_{pg} \;+\; \lambda \sum_g d_g \;+\; M \sum_{p,g} u_{pg}
```

The sum of ranks is the main term. λ (default 1.5) sets how much one seat off the preferred count costs compared with dropping one place in someone’s ranking. M (default 100) makes an unranked seat a last resort.

### Two-stage solve

1. **Stage 1, Yes players only**: solve the model above with Maybes left out. This fixes which games run and where every Yes player sits.
2. **Stage 2, Maybes**: with stage 1’s seating fixed, seat each Maybe at a running game they ranked, minimising their rank sum, without breaking any table’s maximum. A Maybe with no valid seat is listed as “unseated, if coming”.

A Maybe’s choices therefore never change a Yes player’s seat, and because stage 1 meets every minimum with Yes players alone, a Maybe not turning up never leaves a game short. Two smaller solves are also faster than one.

### Constraints

1. Every Yes player sits once: Σ\_g x\_pg = 1 for p in Y. A Maybe sits at most once: Σ\_g x\_pg ≤ 1 for p in B.
2. Only running games have players: x\_pg ≤ y\_g.
3. A Yes teacher at every running table (hard): Σ\_{p ∈ T\_g} x\_pg ≥ y\_g.
4. Minimum met by Yes players alone: Σ\_{p ∈ Y} x\_pg ≥ min\_g · y\_g. Maximum counts everyone: Σ\_p x\_pg ≤ max\_g · y\_g.
5. Deviation from preferred, counting everyone seated: d\_g ≥ Σ\_p x\_pg − n\_g · y\_g and d\_g ≥ n\_g · y\_g − Σ\_p x\_pg.
6. Unranked seats only through u: x\_pg ≤ u\_pg wherever r\_pg has no value.

### When no plan exists

If constraint 3 or 4 cannot be met (say, nobody can teach anything that fits), the solver re-runs with that constraint softened under a large penalty, and the plan shows a clear warning such as “Table 3 has no teacher”. The organiser always gets a plan to edit, never a bare error.

### Known limits

- **Fairness**: minimising the total can give one person their 6th choice so that three others get their 1st. Add an optional fairness mode later that first minimises the worst rank, then the total.
- **Rank lists of different lengths**: someone who ranks 2 games and someone who ranks 10 are treated alike at rank 1. That is fine for v1; flag it in user testing.
- **One table per game** in v1. Two tables of a popular game need two teachers; support it later by cloning a suggestion.
- **Single session per night**. Multiple rounds are out of scope.

Tie-breaks are deterministic (by suggestion creation time, then player id), so the same input always gives the same plan, which keeps tests stable.

## Security

The realistic threats are bots and scanners, someone who gets hold of a link, and a mischievous or careless group member, not a targeted attacker. The data is low value with one exception: a date, time and location together tell outsiders when a home will be busy or empty. The design therefore denies by default, checks group membership on the server for every request, keeps secrets out of URLs, and caps abuse so nobody can use up the free tier.

### Threats and day-one controls

| Threat | Example | Controls |
| --- | --- | --- |
| Outsiders reading nights | A scraper or a forwarded link | Every night belongs to a group; every endpoint checks membership; non-members get 404, not 403; no public listing endpoint |
| Guessing or swapping IDs | Editing a night ID in a request | Authorise by membership and role, never by an ID being hard to guess; random UUIDv4; authorisation tests for every endpoint |
| Posting as another player | Scripted requests with someone else’s player ID | 128-bit device secret, stored as a SHA-256 hash, compared in constant time; sent in a header, never a cookie, so cross-site request forgery does not apply |
| Invite code leaks or is guessed | Invite link forwarded beyond the group | Code of at least 12 random base32 characters (60 bits), stored hashed; join attempts rate-limited; admin rotates the code and removes members; code in the URL fragment (`#`), which browsers never send to servers or in Referer headers |
| Secret stolen by injected script | A game name containing a script tag | React escaping only, no raw HTML; strict Content-Security-Policy; no third-party scripts; Zod length and character limits on all text |
| Lost device | Organiser can no longer manage their night | Recovery codes come after MVP (#45); until then a returning player re-joins as new, and a group admin removes the old entry and can reassign the organiser |
| Abuse that exhausts the free tier | A script adds thousands of suggestions; D1 stops until midnight UTC | Cloudflare Turnstile (free) on player and group creation; per-player and per-IP rate limits; caps such as 30 suggestions and 8 date options per night, 200-character fields and 16 KB request bodies. The free plan cannot run up a bill, only stop |
| Vandalism by a member | Mass edits or withdrawals | Soft deletes, plan history, and D1 Time Travel restore (7 days on the free plan) |
| SQL injection | Crafted text in a field | Drizzle or D1 prepared statements only; no SQL built from strings |
| Supply chain or CI compromise | A bad npm release; a leaked Cloudflare token | Lockfile and `npm ci`; Dependabot; few dependencies; GitHub Actions pinned to commit SHAs; Cloudflare API token scoped to this Worker and database, held as a GitHub environment secret; secret scanning on (the repo may be public) |
| Personal data | Names and attendance history | Display names only; a delete-me action; nights purged 3 months after they happen (a night that never got a date, 3 months after its latest date option), or earlier if the group admin deletes them; a short privacy note |

### Hosting headers

GitHub Pages cannot set response headers, so a Content-Security-Policy could only be a meta tag, which cannot block framing or set other protective headers. Cloudflare Pages can set them all from a `_headers` file: a strict CSP, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer` and `Permissions-Policy`. That is the reason the front end moves to Cloudflare Pages (see Hosting options).

### Security tests, written first

- An authorisation matrix: every endpoint × every caller (anonymous, non-member, member, organiser, admin, removed member) with the expected status. A new endpoint with no matrix row fails CI.
- Property-based fuzzing of every Zod schema with fast-check.
- A Playwright check that pages load with no CSP violations.
- Rate-limit tests: the 31st suggestion and the 11th failed join attempt in a window are refused.

### Accepted risks

A group member can still screenshot or forward details, and anyone holding the join code can join until it is rotated. Someone with an unlocked phone acts as that player. These are acceptable for a hobby app, as long as the location hint (FR-GN-2) steers people away from posting full home addresses.

## Testing and delivery plan

Tests first, then code, then user testing, as with dmgCtrl. Build the optimiser first: it is the riskiest part and the reason the app exists, and it needs no server.

### Test layers

| Layer | Tool | Covers |
| --- | --- | --- |
| Unit | Vitest | Schemas, rank validation, name\_key, export text, scoring |
| Optimiser | Vitest + fast-check | Hand-built fixtures with known optimal scores; property tests (everyone seated once, a teacher at every table, sizes within bounds, never worse than a brute-force solver on inputs of 8 players or fewer) |
| API | Vitest with `@cloudflare/vitest-pool-workers` | Every endpoint against a local D1: auth, organiser-only edits, validation errors, rate limits |
| End to end | Playwright (mobile viewport) | Create player → create night → suggest → three players respond → organiser plans → export |
| User test | Your two groups | One real night per group, with a feedback form afterwards |

### Milestones

Each milestone is a GitHub epic with issues per FR ID, feature branches and PRs to main.

1. **M0 Skeleton**: monorepo (`/app`, `/worker`, `/packages/core`), CI running tests, Pages and Wrangler deploys, security headers, Dependabot and secret scanning, an empty installable PWA.
2. **M1 Optimiser**: core package with fixtures, property tests and HiGHS solver, including Maybe rules; a dev-only page to paste JSON and see the plan.
3. **M2 Identity, groups and nights**: FR-ID-1 to 4, FR-GR-1 to 5, FR-GN-1 to 6, with the authorisation matrix, rate limits, Turnstile, D1 migrations and API tests.
4. **M3 Suggestions and responses**: FR-GS-1 to 4, FR-GS-6, FR-RP-1 to 6.
5. **M4 Planning and export**: FR-TP-1 to 6, wiring M1 into the UI.
6. **M5 User testing**: a real night with each group; fix, then decide on v1.1 (BGG search, device transfer, published plans, cross-group nights).

### User-testing questions

- Did ranking take under two minutes on a phone?
- Was the proposed plan one the organiser would have accepted with at most one manual move?
- Did anyone get a game they did not want, and why?
- Did “Maybe” mean anything useful, or should it go?

## Risks and open questions

### Risks

Security risks and their controls are in Security; these are the delivery risks.

| Risk | Impact | Mitigation |
| --- | --- | --- |
| iOS evicts PWA storage after weeks of non-use | Identity lost | Ask for persistent storage; recovery codes after MVP (#45) |
| BGG API needs a registered app and token, and throttles hard | Autocomplete blocked or slow | Keep it out of MVP; when added, proxy through the Worker with the token as a secret and cache results in D1. BGG’s terms allow only non-commercial use |
| Weights (λ, M, Q, Maybe weight) give plans that feel wrong | Organisers stop trusting the plan | Expose weights in a dev panel during user testing; tune from real nights |
| HiGHS WASM bundle size | Slower first load | Lazy-load it on the planning screen only |

### Open questions

- None at present.

## Sources

- [Cloudflare D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)
- [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
- [D1 free tier enforcement, September 2026](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)
- [BGG XML API terms of use](https://rpggeek.com/wiki/page/XML_API_Terms_of_Use)
- [bgg-ts-client README (BGG token requirement)](https://cdn.jsdelivr.net/npm/bgg-ts-client@0.3.0/README.md)
