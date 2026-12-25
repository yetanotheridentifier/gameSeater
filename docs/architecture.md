# Architecture

How the spec (`requirements.md`) maps onto the code: the packages, the data model, the API and the
flow of a request.

## Packages

| Package | Holds |
| --- | --- |
| `packages/core` | Pure TypeScript shared by the app and the Worker: the identity schemas (`identity.ts`), the group, night, suggestion, response and table plan schemas (`groups.ts`, `nights.ts`, `suggestions.ts`, `responses.ts`, `plans.ts`), how a plan is scored and checked (`plans.ts`), the text export of a published plan (`planExport.ts`), the API caps (`limits.ts`: body size, suggestions a night, text fields), the optimiser (`optimiser/`). Request bodies and their caps are stated here once |
| `worker` | The API: a Hono app on Cloudflare Workers with one D1 database (`DB`) and two rate-limit bindings. `src/players.ts`, `src/groups.ts`, `src/nights.ts`, `src/suggestions.ts`, `src/responses.ts` and `src/plans.ts` hold the endpoints, and `src/index.ts` also runs the daily purge of old nights; `src/identity.ts` authenticates callers; `src/body.ts` validates bodies with the core schemas; `src/limits.ts` caps bodies and rate-limits writes; `src/turnstile.ts` checks Turnstile tokens; `src/errors.ts` answers unhandled errors |
| `app` | The PWA. `src/api.ts` is the only module that calls the Worker; `src/player.ts` keeps this device's identity in localStorage; screens live under `src/onboarding/`, `src/nights/`, `src/tables/` (with the optimiser's Web Worker), `src/groups/` and `src/me/`, shared states under `src/states/`, sheets and dialogs in `src/dialogs.tsx`; `src/TurnstileWidget.tsx` renders Cloudflare's widget |

## Identity

There is no login. On first launch the app makes a player ID (`crypto.randomUUID()`, a UUIDv4) and a
device secret (16 random bytes from `crypto.getRandomValues`, sent as 32 lower-case hex digits), and
stores both in localStorage with the chosen display name. Every request that acts as a player carries
the pair in two headers, `X-Player-Id` and `X-Player-Secret`; registration included, so the secret
travels the same way every time and never in a URL, body or cookie.

The server keeps only the SHA-256 of the secret. `requirePlayer` (`worker/src/identity.ts`) looks the
ID up, hashes the presented secret and compares the two digests in constant time; an unknown ID, a
deleted player, a wrong secret and malformed headers all get the same 401. See `security.md` for the
reasoning behind the hash.

The app saves the identity before it asks the server to register it, marked unregistered, and marks it
registered once the server answers. A registration whose answer is lost is retried with the same ID
and secret, which the server accepts as the same registration.

Display names are 2 to 24 characters after tidying (composed to NFC, trimmed, runs of spaces made one):
letters and digits of any script with their accents, spaces, and `.`, `'`, `’` and `-`. Two names are
the same name when their name keys match: lower-cased, with everything but letters and digits removed
(`nameKey` in `packages/core/src/identity.ts`, which game names use too). A name with no letter or
digit keeps its punctuation, so two of those match only when they are the same. A matching player name
is a warning, never a refusal (FR-ID-3). The welcome screen shows it when it knows the group being joined
(`Welcome`'s `group` prop), which the invite flow fills from `POST /groups/invite`.

## Groups

A group is made with a single-use creation code the owner issues (`npm run creation-code`,
`operations.md`); its maker becomes its admin. Members join with the group's invite link,
`/join#g=<groupId>&c=<code>`: the code sits in the fragment, which the browser never sends to a server,
and the app posts it in a request body. Creation and join codes are 16 random base32 characters (80
bits, `codeSchema` in `packages/core/src/groups.ts`), typed in any case with spaces or hyphens; the
database keeps only their SHA-256.

The invite flow (`app/src/App.tsx`): on `/join` the app reads the fragment, replaces the address with
`/` so the code leaves the history, and asks the server whether the code is current
(`POST /groups/invite`). A refused code, or a link missing a part, shows S16 ("This invite link no
longer works"), which names no group. Otherwise a visitor with no identity goes through Welcome, with
the group's name and members' names for the duplicate-name warning; then a player who is already a
member lands on the group, and anyone else sees S4 (the group's name and member count, Join or Not now).

Since the server keeps only hashes, a member can share the invite link only with a code their device
has seen: the one it joined with, or the one the server sent when the player created the group or
rotated its code. The device keeps each with the time the server says it was issued
(`app/src/groups/inviteCodes.ts`, localStorage `gameseater.inviteCodes`), and S13 offers Share invite
link only while that matches the group's `codeIssuedAt`. A member whose code the admin has since
replaced sees no Share row until they open the new link.

An admin can rename the group (API only, no screen), make a new invite link, make another member
admin (there can be several), and remove a member. Removal is not a ban: a removed member can rejoin
with a current link, so the admin rotates the code to keep them out. Any member can leave, except
the last admin while others remain (409 `last-admin`), so a group always has an admin. Deleting a
player takes them out of every group and deletes their responses. Groups have no
organiser role: the organiser is the member who made a night.

## Nights

Any member can plan a night in their group and becomes its organiser. The organiser and the group's
admins can edit its start and location, or cancel it: a cancelled night stays in the lists, marked, and
cannot be edited or brought back. Only a group admin can delete a night outright. A start must be still
to come when the night is made or moved; an unchanged start may have passed, so the place can be
corrected during the night.

A night has no end time, so it stays in Upcoming to the end of the calendar day it starts on and is in
Past from the following midnight. That is midnight in the night's own zone (the zone of the device it
was made on, kept with it), so it moves for every member at the same moment, wherever they are.
`nightIsPast` in `packages/core/src/nights.ts` is the one statement of this rule. `GET /nights` narrows
by start time in SQL and applies it to what is left. A zone the server does not know is read as UTC.

Starts are stored in UTC and shown in the viewer's own zone (`nightTime` in the same file). The
location is free text of up to 200 characters. While it is typed, the form offers up to 10 of the
group's own earlier locations that start with the same letters, latest first, cancelled nights
included. Upper and lower case match for the letters A to Z only.

Nights are deleted 3 months after they start by a daily scheduled run (`operations.md`).

A night's share link is `/n/<nightId>`. The app reads the ID once, replaces the address with `/` so
the ID is not left on show, and opens the night after any onboarding. The link grants nothing: only
current members of the group get the night, and everyone else sees "This link doesn't work" (S16),
as they do for a night that never existed or has been deleted.

The client makes the night's ID when the New night form opens and sends the same one on every try, so
a retry after a lost answer finds the night already made.

## Date polls

A night can be made before its date is known (FR-DP-1 to 10). It is then `finding_date`: it has no start,
its location is optional, and it has 2 to 8 date options, each a start no other option of the night has,
in the future when added. `dateOptionsSchema` in `packages/core/src/nights.ts` holds the count and the
repeats; the Worker holds the future. The organiser and group admins replace the options whole
(`PUT /nights/:nightId/date-options`): an option kept keeps its start and its answers, one left out goes
with its answers, and an option's start is never edited, so no answer moves to another time. The one
exception is moving the night to another time zone (`PATCH` with `{ "timeZone" }`): each option keeps its
entered date and start time, read on the clock of the new zone (`zonedInputs` and `zonedStart`), so its
moment changes while its ID, answers, Best for me and host ticks stay. It is refused (409) if an option
would then be in the past (`options-in-past`) or two would share a start (`options-collide`). It runs as one
D1 batch guarded on the night still finding a date, in the zone read, with the options read; the options go
through a placeholder start first because the table holds each start once. They can also set the location
(`PATCH` with `{ "location" }`), and cancel the night as any other.

Each member answers each option Yes, Maybe or No, and may mark one, answered Yes or Maybe, Best for me
(`saveDateAnswersBodySchema` in `packages/core/src/datePolls.ts`). Answers are saved whole, in one
transaction that asks the night is still finding a date and every option answered is one of it.

While the date is open there is no attendance. A member ranks games, and ticks Can teach, only once they
have said Yes or Maybe to some option, and suggests a game only once they have said Yes to one; the
Worker asks this inside the insert or the save, so an answer changed meanwhile cannot slip past it. A
member who goes back to No keeps their ranking and their games, but the ranking counts for nothing,
as a No's does on a dated night (`RANKING_COUNTS` in `worker/src/nights.ts`). A ranking is saved
without attendance (`attendance` is `NULL`), and `PUT /nights/:nightId/my-response` refuses attendance
until the date is picked and needs it after.

Every member sees, per option, how many said Yes and Maybe and how many marked it Best for me, never
who, and whether it is Enough: its Yes count is at least the smallest min players among the games
suggested by the members who said Yes to that option. `dateOptionTallies` in
`packages/core/src/datePolls.ts` is the one statement of that.

A poll can take I can host (FR-DP-10): `hosting` on the new night, off when left out, and
`PATCH { "hosting" }` by the organiser or a group admin while the night is finding a date. With it on, a
member's answer to an option can carry `canHost`, which the schema refuses beside a No; the Worker
refuses any `canHost` while the poll has it off (409 `hosting-off`), and stores a tick only while
`nights.hosting` is 1 in the same statement, so one cannot land after the setting is turned off.
Turning it off clears every tick in the same transaction. The tally then counts each option's hosts
(`hosts`) and says whether the caller is one (`myHost`); only for the organiser and group admins does it
name them (`hostNames`), and no other member's response carries a name. Pick this date lists the chosen
option's hosts and fills the location with "<name>'s" on a tap; the pick deletes the ticks with the
answers. The new fields of the night are optional in `nightDetailSchema`, so an app on the new build
still reads a night from a Worker on the old one.

The organiser or a group admin picks an option still to come (`POST /nights/:nightId/pick-date`), with a
location if the night has none. In one transaction each member's answer to it becomes their attendance,
the night becomes open at that start, and every option and answer is deleted. Members who did not answer
it are unanswered, and the rankings and Can teach ticks of everyone who did not answer it Yes or Maybe
(unanswered or No) are deleted in the same transaction; a Yes or a Maybe keeps theirs. A pick cannot be undone. Until then the night cannot be
locked, so no tables can be planned.

A night with no date is listed by its options: under Upcoming, by the soonest still to come, while there
is one, and under Past, by the latest, once every option has started (`everyOptionPassed`). It is purged
3 months after its latest option. A night cancelled before a pick keeps its options, for both.

In the app, a night with a `null` start is a night finding a date. `NightForm.tsx` makes and edits the list
of options (a new night chooses Set a date or Find a date; an edit keeps the IDs of the options that stay).
Saving Edit night is two calls, the options and then the location, and the options stay saved if the
location then fails. `DatePoll.tsx` holds the options on the night with their counts, Enough marks and the
player's own answers (`DateOptionList`), Your dates (`YourDates`, which saves every answer at once) and Pick
this date (`PickDate`). The night list shows the number of options in place of a day. For a poll the Worker's
list also sends `earliestOptionAt` (the earliest option still to come, or `null`) and `answeredAnyDate`
(whether the caller has answered any option), both optional in the schema; the row reads "Find a date · from
Sun 11 Jan", and shows Reply until the caller has answered a date. A poll's night (list and detail) also sends
`timeZone`, the night's zone, again optional in the schema so an older Worker's answer still reads. Every time of
every night (the list row, the night, its options, Your dates, Pick this date, Your table, the published plan
and the shared text) is written in that zone whoever reads it, and in the viewer's zone only when a Worker
sends none (NFR-12). Where the viewer is in another zone, the zone is named once beside the time ("19:00
Lisbon time", `zoneNote`).

The organiser chooses the zone on New night, from the zones the browser lists
(`Intl.supportedValuesOf('timeZone')`), starting at the phone's. The date and time they enter are read in that
zone (`zonedStart`): a time the clocks skip moves on by the gap (01:30 London on 28 March 2027 is 02:30 summer
time), and one they repeat takes its first occurrence. Edit night shows the date and time as they are in the
night's zone, and changing the zone keeps the entered date and time, which then mean the new zone. A night
finding a date keeps its zone once made, since its dates are fixed moments. The Worker accepts only a zone the
runtime knows (`timeZoneSchema`).

## Game suggestions

A member who has said Yes to a night that is open and not past suggests a game for it (`canSuggest`): a Maybe,
a No or a member who has not answered cannot, and nor can anyone on a night that is locked, cancelled or over
by `nightIsPast`. The insert checks the caller's Yes in the same statement. A game stays when its suggester
later changes to Maybe or No. While the night takes games, the player who suggested a game can edit or
withdraw it. A group admin can withdraw anyone's game, including one whose suggester has left the group,
but not edit it: the app gives admins a withdraw button on the rows of other players' games. The night's
organiser can do neither unless they are an admin. A past, locked or cancelled night keeps its games as
they are.

A suggestion says how many players the game is best with ("Best"), 2 to 30, and may set a min and a
max around it. One that is not set is automatic: it is stored as `NULL` and follows Best, one either
side and never outside 2 to 30 (`playerRange` in `packages/core/src/suggestions.ts`, the one statement
of the defaults). Anything that needs the counts, the optimiser's input included, takes them from there.

A night holds one game of each name (FR-GS-3), compared by `nameKey`: case, spaces, punctuation and
signs such as ™ do not count, in any script; accents do, so "Café" is not "Cafe". The form compares what is typed
with the night's games and, on a match, offers "Rank it instead", which opens My response with that
game in view and focused, ready to rank. The server refuses a duplicate the form could not know about, and the app then
reloads the night, so the same prompt appears.

While a name is typed, the form offers up to 10 names of games suggested on the group's nights (FR-GS-6),
this one and cancelled ones included, most recently suggested first. Matching (`matchingGameNames` in
`packages/core/src/suggestions.ts`) is by the start of the name key with accents ignored too, so "cafe"
offers "Café" and near-duplicate spellings are avoided. A letter such as "ø", which Unicode does not
treat as an accented one, matches only itself. Each name key is offered once, as it was last spelled.
Withdrawn games are left out, since a name may have been withdrawn for being wrong. SQLite cannot ignore
accents, so the Worker reads the group's names, at most the latest 1,000
(`API_LIMITS.gameNamesSearched`), and matches them itself. Picking a name fills in the name only. The
form shares its type-ahead with the location field (`useTypeAhead.ts` and `Offers.tsx` in
`app/src/nights`).

The duplicate rule and the cap of 30 hold against requests that arrive together, because the database
applies them: a unique index holds names, and the insert statement itself counts the night's games and
checks its status.

**Withdrawing is a soft delete**: it sets `withdrawn_at` and keeps the row.

- A saved table plan refers to games by ID and is kept as history, so a game withdrawn after a night is
  unlocked again still has a name for it.
- The spec counts soft deletes among its controls against vandalism.
- The unique index covers live games only, so the name is free at once, for anyone, under a new ID.
- The cost is that every query that lists, counts or changes games must say `withdrawn_at IS NULL`, and
  that anything tied to a live game does not go by itself: a cascade fires only when the night is
  deleted, so whatever refers to a suggestion is removed by the transaction that withdraws it. That one
  takes the game out of every ranking and moves up each player's games below it.

## Responses

A response is a player's Yes, Maybe or No to a night, the games they would play in order, and which of
those they can teach (FR-RP-1 to 6). It is saved whole, in one request that replaces the one before. The
Worker writes it in one transaction whose every statement asks that the night is open and every ranked
game is a live one of that night, so a response is stored entirely or not at all, even as the night
locks or a game is withdrawn. Responses close when the night is locked, cancelled or past
(`canRespond`); while it is finding a date, see Date polls. A No holds no ranking: saving a response with
attendance No stores an empty ranking whatever the body carried, and a response without attendance on a dated
night is refused, so only a Yes or Maybe ever has ranks.

Ranks run from 1 with no gaps or ties. `rankingOf` in `packages/core/src/optimiser/schema.ts` is the one
statement of that, used for the request, the answers and the optimiser's input. A No keeps its ranking,
in case the player changes back, but it counts for nothing until they do.

**Who sees what.** A ranking is seen by its own player, and by the night's organiser and the group's admins,
who get them all from `GET /nights/:nightId/responses`. Every member sees, on the night, the names of
those who said Yes or Maybe, how many said No, and for each game how many of those coming ranked it and
how many can teach it. Only a Yes counts as a teacher, as in the optimiser (FR-TP-5).

Whatever shows or counts players' replies reads them through `CURRENT_REPLIES` in
`worker/src/publishedPlan.ts`,
which joins to current members. A player who leaves or is removed disappears from the night, and their
response returns if they rejoin while the night is still there.

In the app, My response (`app/src/nights/MyResponse.tsx`) keeps changes on the screen until Save. Going
back with unsaved changes asks whether to save or discard them. If a ranked game was withdrawn meanwhile,
the save is refused, and the app drops that game, says so and lets the player check before saving again;
if the night closed, it shows what was last saved. The Yes, Maybe and No buttons on the night itself
save at one tap, sending the ranking as it stood.

Games are ranked in `Ranking.tsx`: + adds one at the end, and a handle drags it, with pointer events
rather than a library. The game's name opens a sheet with Move up, Move down and Remove, which needs no
dragging and works by keyboard and screen reader (NFR-9); every move is announced and keeps the focus
with the game.

My response is the full height of the phone: a screen marked `data-full-screen` hides the tab bar
(`App.tsx`).

## Table plans

The night's organiser and the group's admins (`canPlan`) lock a night, plan its tables, change them by hand
and publish them (FR-TP-1 to 5). Any of them can do any of it, and the last save wins (NFR-7).

**Locking** sets the night's status, which every write of a response or a suggestion already asks to be
`open` inside its own statement, so one that races the lock is either stored before it or refused. The app
reads the responses to plan from after the lock. The night's own details can still be edited. **Unlocking**
retires every plan of the night: members stop seeing the tables at once, and locking again starts with no
plan, so a plan made from old responses is never shown as current. The app asks first when there is a plan
to lose. A cancelled or past night can be neither locked, unlocked nor planned (409 `night-closed`). A past
night still shows the tables it was played with; a cancelled one shows none.

**A plan** is a list of tables, each a game's ID and its players' IDs, Maybes with the rest. The app solves
it (`docs/optimiser.md`); the server never does. `packages/core/src/plans.ts` turns responses and games
into the optimiser's input and scores and checks any plan (`planInput`, `assessPlan`), and both sides use
it: the app after every move, and the Worker on every save, from its own responses and games. The Worker
refuses a plan that seats anyone who is not coming or uses a game that is not live (409 `plan-outdated`),
and will not publish one with a table outside its range, or with no table (409 `not-publishable`). The
insert asks that the night is still locked and has not changed since those responses were read.

**Saving.** Every save is a new row, never a change to an old one, with an ID made by the client so that a
retry stores nothing twice. The latest is the draft; the latest published one is what members see, so moves
made after publishing change nothing for them until Publish changes. The last 20 versions
(`PLAN_LIMITS.versionsPerNight`) and the two latest published ones are kept: the second is how the
Worker knows a published plan replaced a different one (`updatedPlan`, below).

**Who sees what.** Members get the published plan only, from `GET /nights/:nightId/plan`: each table's
number, game and best count, and its players' names, who is teaching and who is a Maybe. No picks, score or
other warning goes to them, nor who else has no seat, nor that a draft exists. `GET /nights/:nightId` adds whether
tables are published (`tablesPublished`) and the caller's own (`yourTable`). With tables published and no
table of their own, a player who said Yes or Maybe reads "You don't have a seat yet" on the night, which the
app tells from those two and their own reply (`myAttendance`); someone who said No or never replied reads
nothing of it. All three are about the caller and the published plan, so a draft changes none of them. Names, Maybes and teachers are
looked up when the plan is read, so a player who has left or deleted themself shows as "Former player" and
their name is in no stored plan. Tables are numbered in the order their games were suggested. When several
Yes players at a table can teach, the first to have joined the group is shown as teaching (`arrangeSeats`);
rankings play no part in that, since every member sees it.

In the app, `app/src/tables/PlanTables.tsx` is the planning screen and `Tables.tsx` the members' view, which
puts their own table first. Planning saves the draft after the solve and after every move, one save at a
time: moves made while one is on its way are sent together as the newest plan. A move is chosen from a
sheet that says the player's pick and what the move breaks, so it works by keyboard and screen reader; it is
announced, and the focus goes with the player. The words for scores, warnings and moves are in `planText.ts`.

**Sharing as text** (S11, `SharePlan.tsx`). The organiser and group admins can turn the published plan into
plain text. `planExportText` in `packages/core/src/planExport.ts` builds its tables from what members get from
`GET /nights/:nightId/plan`: the night (group, date and 24-hour time in the viewer's zone, location), each
table with its teacher, "(if coming)" after a Maybe and "Former player" for someone who has gone, a "No
teacher" line for a table without one, and `Full plan: <link>` from `nightLink`, which carries only the
night's ID. Between the tables and the link, `Not seated:` names everyone coming who has no seat in the
published plan, or is left out when there is nobody: Yes players then Maybes, "(if coming)", each in the
order they joined the group (`unseatedPlayers`). The app works that out from `GET /nights/:nightId/responses`
and the published tables in `GET /nights/:nightId/plans`, both only for those who manage the night. Someone
who has left or deleted themself has no reply there, so is not listed. The screen reads all of it when it
opens, so the text is ready before a tap: iOS refuses the share sheet after any wait. Share (`shareText` in
`shareLink.ts`) hands over the text alone, link included, and copies it where there is no share sheet;
closing the sheet is not an error. While there are changes not yet published, the planning screen still
offers the plan members see, never the draft.

`updatedPlan` is a field of `GET /nights/:nightId/plans` (and of the answer to a save), and the text starts
"Updated plan" when it is true. It is true when the night's two latest live published versions differ.
Unlocking retires every version, so the first plan published after planning afresh is not an update. It is
optional in the schema so the app still reads an older Worker's answer.

## Data model

D1 is SQLite. Tables are `STRICT`, times are UTC as ISO 8601 text with milliseconds (what
`Date.prototype.toISOString` writes), and IDs are UUIDv4 text made by the client.

### `players` (`worker/migrations/0002_players.sql`)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | The client's UUIDv4, 36 characters |
| `display_name` | `TEXT` | 2 to 24 characters; `NULL` once deleted |
| `secret_hash` | `TEXT` | SHA-256 of the device secret, 64 hex digits; `NULL` once deleted |
| `created_at` | `TEXT NOT NULL` | When the player registered |
| `deleted_at` | `TEXT` | When the player deleted themself; `NULL` while live |

A table `CHECK` keeps a row either live (name and hash set, `deleted_at` null) or deleted (name and
hash null, `deleted_at` set). Deleting is a soft delete: the row stays, so whatever refers to the
player keeps a valid reference (the spec shows such a player as "Former player"), while the name and
the hash are erased and the ID can never be registered or used again. The spec's `recovery_hash` column is not there yet: it comes with
recovery codes.

### `creation_codes`, `groups`, `memberships` (`worker/migrations/0003_groups.sql`)

| Table | Column | Notes |
| --- | --- | --- |
| `creation_codes` | `code_hash TEXT PRIMARY KEY` | SHA-256 of the code, 64 hex digits |
| | `created_at`, `used_at` | `used_at` is `NULL` until redeemed |
| | `used_by`, `group_id` | The player who redeemed it and the group it made; set together with `used_at` (table `CHECK`) |
| `groups` | `id TEXT PRIMARY KEY` | The client's UUIDv4 |
| | `name` | 2 to 40 characters |
| | `join_code_hash` | SHA-256 of the current join code, unique; rotating replaces it |
| | `join_code_set_at` | When the current code was made (the API's `codeIssuedAt`) |
| | `created_by`, `created_at` | |
| `memberships` | `(group_id, player_id)` primary key | |
| | `role` | `admin` or `member` |
| | `joined_at`, `removed_at` | A member has `removed_at` `NULL`; leaving and removal set it, joining again clears it |

An index on `memberships (player_id)` for current members serves the "my groups" list.

### `nights` (`worker/migrations/0004_nights.sql`, made again in `0008_date_polls.sql`)

| Column | Notes |
| --- | --- |
| `id TEXT PRIMARY KEY` | The client's UUIDv4 |
| `group_id`, `organiser_id` | The group, and the player who made the night |
| `starts_at_utc` | A `CHECK` holds it to the millisecond UTC form, because the lists and the purge compare it as text. `NULL` while finding a date, and after a cancel before a pick |
| `tz` | The night's IANA zone: the organiser's device's, unless they chose another; every time of the night is written in it and its midnight ends the night's day |
| `location` | 1 to 200 characters; may be `NULL` only while there is no start |
| `status` | `finding_date`, `open`, `locked` or `cancelled` |
| `hosting` | 0 or 1, default 0: the poll takes I can host. Added by `0009_i_can_host.sql` |
| `created_at`, `updated_at` | |

An index on `(group_id, starts_at_utc)` serves the lists and the location suggestions. Every table that
refers to `nights` must say `ON DELETE CASCADE`, so that deleting a night, by hand or by the purge,
takes everything about it; `worker/src/nights.test.ts` fails on a table that does not.

SQLite cannot change a `CHECK` in place, so `0008_date_polls.sql` makes `nights`, `suggestions`,
`responses`, `preferences` and `plans` again, copies every row and renames the new tables into place. It
drops the old tables children first: dropping `nights` while other tables refer to it would delete their
rows by cascade, since D1 always has foreign keys on. `worker/src/migration0008.test.ts` applies it over
0001 to 0007 with rows in every table and checks they all come through.

### `date_options` and `date_answers` (`worker/migrations/0008_date_polls.sql`)

| Column of `date_options` | Notes |
| --- | --- |
| `id TEXT PRIMARY KEY` | The client's UUIDv4 |
| `night_id` | The night, `ON DELETE CASCADE`; unique with `starts_at_utc` |
| `starts_at_utc` | As in `nights`; never changed |
| `created_at` | |

| Column of `date_answers` | Notes |
| --- | --- |
| `option_id`, `player_id` | The primary key: one answer per member per option |
| `night_id` | The option's night: `(option_id, night_id)` refers to the option, `ON DELETE CASCADE` |
| `answer` | `yes`, `maybe` or `no` |
| `best` | 0 or 1; a `CHECK` refuses 1 on a No, and a unique index on `(night_id, player_id)` where it is 1 allows one per member per night |
| `can_host` | 0 or 1, default 0: I can host on this option; a `CHECK` refuses 1 on a No. Added by `0009_i_can_host.sql` |
| `updated_at` | |

Indexes on `date_answers (night_id, player_id)` and `(player_id)` serve the tally and deleting a player.

`0009_i_can_host.sql` adds `nights.hosting` and `date_answers.can_host` in place with `ALTER TABLE ADD
COLUMN` and a default, so no table is made again and every row keeps its values.
`worker/src/migration0009.test.ts` applies it over 0001 to 0008 with rows in every night table and
checks they all come through, with both columns 0. `worker/src/migrationHarness.ts` is the shared
harness of the migration tests.

### `suggestions` (`worker/migrations/0005_suggestions.sql`)

| Column | Notes |
| --- | --- |
| `id TEXT PRIMARY KEY` | The client's UUIDv4 |
| `night_id` | The night, `ON DELETE CASCADE` |
| `name`, `name_key` | 1 to 200 characters as typed, and what `nameKey` makes of it, never empty |
| `preferred_players` | Best, 2 to 30 |
| `min_players`, `max_players` | `NULL` while automatic; otherwise a `CHECK` keeps min ≤ Best ≤ max |
| `suggested_by`, `created_at` | The night lists its games by `created_at`, then `id` |
| `withdrawn_at` | `NULL` while the game is live |

A unique index on `(night_id, name_key)` covers live games only; a second on `(night_id, created_at, id)`
serves the list and the cascade. The spec's `bgg_id` column is not there: it comes with the
BoardGameGeek search.

### `responses` and `preferences` (`worker/migrations/0006_responses.sql`, made again in `0008`)

| Column of `responses` | Notes |
| --- | --- |
| `night_id`, `player_id` | The primary key: one response each. The night is `ON DELETE CASCADE` |
| `attendance` | `yes`, `maybe` or `no`; `NULL` for a ranking with no attendance yet (Date polls) |
| `updated_at` | |

| Column of `preferences` | Notes |
| --- | --- |
| `night_id`, `player_id` | The response the ranked game belongs to, `ON DELETE CASCADE` |
| `suggestion_id` | The game, `ON DELETE CASCADE`; with the two above, the primary key |
| `rank` | 1 to 30, 1 the most wanted |
| `can_teach` | 0 or 1 |

No unique index holds `rank`: closing up the ranks after a withdrawn game moves several rows in one
`UPDATE`, which SQLite would refuse part way. Indexes on `responses (player_id)` and
`preferences (suggestion_id)` serve deleting a player's responses and withdrawing a game.

### `plans` (`worker/migrations/0007_plans.sql`)

| Column | Notes |
| --- | --- |
| `seq INTEGER PRIMARY KEY` | The order of saving, which a clock could not give for two that arrive together |
| `id` | The client's UUIDv4, unique |
| `night_id` | The night, `ON DELETE CASCADE` |
| `created_by`, `created_at` | Who saved it, and when |
| `plan_json` | `[{ "gameId", "playerIds" }]`: IDs only, never a name |
| `score_json` | The optimiser's score of it, worked out by the Worker; no endpoint returns it |
| `published` | 0 or 1 |
| `retired_at` | Set when the night is unlocked; `NULL` for a plan that still counts |

An index on `(night_id, seq)` finds a night's latest plans and serves the cascade.

## API

Every endpoint has a row in the authorisation matrix (`worker/src/authMatrix.ts`, see
`security.md`). Bodies are JSON, validated with the core schemas; a body that fails gets 400 with
`{ "error": "invalid-body", "fields": [...] }` naming the fields at fault.

Request bodies are strict: a field the schema does not name is refused. Answers are not: the app checks
the fields it knows and ignores any other, at every level, so an installed app that has not updated yet
keeps working with a newer Worker that has added a field.

| Method and path | Who | Body | Answers |
| --- | --- | --- | --- |
| `GET /health` | Anyone | | 200 `{ "ok": true }` |
| `POST /players` | Anyone with a Turnstile token | `{ "displayName" }`, identity in the headers, the widget's token in `X-Turnstile-Token` | 201 `{ "id", "displayName" }`; 200 with the player as first registered when the same ID and secret register again (with a fresh token); 400 for missing or malformed identity headers or body; 403 `turnstile` when the token is missing or fails; 409 when the ID is registered with another secret, or was deleted |
| `PATCH /players/:playerId` | The player themself | `{ "displayName" }` to rename, or `{ "delete": true }` | 200 `{ "id", "displayName" }` after a rename; 204 after a delete, which also takes the player out of every group and deletes their responses; 400 for a bad body; 401 without a live player's identity; 404 when `:playerId` is not the caller |
| `GET /groups` | Any player | | 200 `[{ "id", "name", "memberCount", "role" }]`, the caller's groups by name |
| `POST /groups` | Any player with a Turnstile token | `{ "id", "name", "creationCode" }`, token in `X-Turnstile-Token` | 201 `{ "group", "joinCode" }` (the group as `GET /groups/:groupId` gives it); 200 with a fresh join code when the same player retries the same group; 403 `creation-code` for a code never issued or already used; 403 `turnstile`; 409 `id-taken` |
| `POST /groups/invite` | Anyone holding the code | `{ "groupId", "code" }` | 200 `{ "id", "name", "memberNames" }`; 404 for a wrong, old or unknown code; 429 past 10 code checks a minute from one IP |
| `POST /groups/join` | Any player holding the code | `{ "groupId", "code" }` | 200 with the group; a member stays as they are, a removed member rejoins as a member; 404 and 429 as above |
| `GET /groups/:groupId` | Members | | 200 `{ "id", "name", "role", "codeIssuedAt", "members": [{ "id", "displayName", "role" }] }` |
| `PATCH /groups/:groupId` | Admins | One of `{ "name" }`, `{ "rotateCode": true }`, `{ "removeMember": playerId }`, `{ "makeAdmin": playerId }` | 200 with the group, or `{ "group", "joinCode" }` after a rotation; 403 for a member who is not an admin; 404 when the target is not a member; 409 `last-admin` when the last admin removes themself while others remain |
| `POST /groups/:groupId/leave` | Members | | 204; 409 `last-admin` as above |
| `GET /nights` | Any player | | 200 `[{ "id", "groupId", "groupName", "startsAt", "location", "status", "dateOptionCount", "myAttendance" }]` (`null` before the caller replies) across the caller's groups: upcoming, soonest first (no query, or `?from=now`), or past, latest first (`?to=now`). A night with no date has `null` `startsAt` and its number of options, and is placed by them (Date polls); 400 `invalid-query` for any other query |
| `POST /groups/:groupId/nights` | Members | `{ "id", "startsAt", "timeZone", "location" }`, or `{ "id", "timeZone", "dateOptions": [{ "id", "startsAt" }] }` with an optional `"location"` and `"hosting"` (I can host, `false` when left out) to find a date | 201 with the night: a list entry plus `canEdit`, `canDelete`, `canRespond`, `canSuggest`, `canPlan`, `tablesPublished`, `yourTable` (a table as `GET /nights/:nightId/plan` gives it, or `null`), `"attendees": [{ "displayName", "attendance" }]` (Yes first, then Maybe), `declined` (how many said No), `"suggestions": [{ "id", "name", "preferredPlayers", "minPlayers", "maxPlayers", "canEdit", "rankedBy", "teachers" }]`, oldest first, with a `null` min or max for an automatic one, and `"dateOptions": [{ "id", "startsAt", "yes", "maybe", "best", "enough", "myAnswer", "myBest" }]`, soonest first, while finding a date (otherwise empty), each with `hosts` and `myHost` while the poll takes I can host, and `hostNames` for the organiser and group admins only, and `hosting`; 200 when the same player retries the same night; 400 `starts-in-past` (for any option too); 409 `id-taken` (for any option too) |
| `GET /groups/:groupId/locations?q=` | Members | | 200 with up to 10 locations as strings; 400 `invalid-query` |
| `GET /groups/:groupId/games?q=` | Members | | 200 with up to 10 game names as strings; 400 `invalid-query` |
| `GET /nights/:nightId` | Members of its group | | 200 with the night |
| `PATCH /nights/:nightId` | The organiser and group admins | `{ "startsAt", "location" }` (with an optional `"timeZone"`, to move the night to that zone), `{ "location" }`, `{ "timeZone" }` (alone, on a night finding a date: moves every option to the same date and time in that zone), `{ "cancel": true }`, `{ "locked" }` (`true` or `false`), or `{ "hosting" }` (`true` or `false`; `false` clears every host tick) | 200 with the night; 400 `starts-in-past`; 403 for another member; 409 `cancelled` when editing a cancelled night, `finding-date` when giving a start to a night finding a date, `night-closed` when locking or unlocking a night finding a date, cancelled or past, `not-finding-date` for `hosting` or `timeZone` alone on a night with a date or cancelled, `options-in-past` or `options-collide` when `timeZone` alone would leave an option in the past or two with one start |
| `PUT /nights/:nightId/date-options` | The organiser and group admins | `{ "options": [{ "id", "startsAt" }] }`, 2 to 8 | 200 with the night; 400 `option-changed` (a kept option with another start) or `starts-in-past` (a new one); 403 for another member; 409 `not-finding-date` or `id-taken` |
| `PUT /nights/:nightId/my-date-answers` | Members of its group | `{ "answers": [{ "optionId", "answer", "canHost" }], "best" }` (`best` an option answered Yes or Maybe, or `null`; `canHost` optional, and refused beside a No) | 200 with the night; 409 `not-finding-date`, `option-gone`, `night-changed`, `hosting-off` (a `canHost` while the poll has I can host off) or `night-closed` (every option has started); nothing is saved on any refusal |
| `POST /nights/:nightId/pick-date` | The organiser and group admins | `{ "optionId" }`, and `"location"` when the night has none | 200 with the night, now open; 400 `starts-in-past` or `location-needed`; 403 for another member; 409 `not-finding-date`, `option-gone` or `night-changed` |
| `DELETE /nights/:nightId` | Group admins | | 204; 403 for another member, the organiser included |
| `POST /nights/:nightId/suggestions` | Members of its group | `{ "id", "name", "preferredPlayers" }`, and optionally `"minPlayers"` and `"maxPlayers"` (missing or `null` for automatic) | 201 with the night; 200 when the same player retries the same suggestion; 409 `duplicate`, `cap-reached` (30 on the night), `needs-yes` (the caller has not said Yes to the night, or to any option while it is finding a date), `night-closed` or `id-taken` |
| `PATCH /suggestions/:suggestionId` | The suggester; group admins to withdraw only | The same fields without the ID, all replaced, or `{ "withdraw": true }` | 200 with the night, also when it is already withdrawn; 403 for any other member, and for an admin editing someone else's game; 404 for editing a withdrawn game; 409 `duplicate` or `night-closed` |
| `GET /nights/:nightId/my-response` | Members of its group | | 200 `{ "attendance", "ranking": [{ "gameId", "rank", "canTeach" }] }`, the caller's own, first choice first; `attendance` is `null` before they reply |
| `PUT /nights/:nightId/my-response` | Members of its group | The same, with an attendance, or without one while the night is finding a date | 200 with the night; 400 `invalid-body` naming `attendance` when it is missing on a dated night or sent to one finding a date; 409 `game-gone` when a ranked game is not a live one of the night, `needs-yes-or-maybe` while finding a date without a Yes or Maybe on any option, `night-changed` when the date was picked meanwhile, or `night-closed`; nothing is saved on any refusal |
| `GET /nights/:nightId/responses` | The organiser and group admins | | 200 `[{ "playerId", "displayName", "attendance", "ranking" }]` for everyone who said Yes or Maybe; 403 for another member |
| `GET /nights/:nightId/plan` | Members of its group | | 200 `[{ "number", "gameName", "preferredPlayers", "yours", "players": [{ "displayName", "you", "maybe", "teaching" }] }]`, or `null` when no plan is published; `displayName` is `null` for a former player |
| `GET /nights/:nightId/plans` | The organiser and group admins | | 200 `{ "notReplied": [names], "plan": { "tables": [{ "gameId", "playerIds" }], "published" }, "updatedPlan" }`: the plan as last saved, and the published tables or `null`; `plan` is `null` when none is saved since the last lock; `updatedPlan` is true when the published plan replaced a different one since the last lock; 403 for another member |
| `POST /nights/:nightId/plans` | The organiser and group admins | `{ "id", "tables", "publish" }` | 201 with the same; 200 when the same player retries the same save; 403 for another member; 409 `night-closed` (not locked, over, or changed meanwhile), `plan-outdated`, `not-publishable` or `id-taken`; nothing is saved on any refusal |

Every `/groups/:groupId`, `/nights/:nightId` and `/suggestions/:suggestionId` path answers 404 to a
non-member, a removed member and an unknown group, night or suggestion alike.

No response carries the secret or its hash. Every endpoint can also answer:

| Status | `error` | When |
| --- | --- | --- |
| 413 | `too-large` | A request body over 16 KB (`API_LIMITS.bodyBytes`), refused before it is read |
| 429 | `rate-limited` | Too many writes a minute from one IP, or by one player; `Retry-After: 60` |
| 503 | `daily-limit` | D1's free daily limit is used up; `Retry-After` counts to midnight UTC, when it resets |
| 500 | `internal` | Anything else that went wrong, with no detail |

The app shows the daily limit as the "gameSeater is resting" state in place of the current screen
(`app/src/states/Resting.tsx`), with the reset time in the viewer's zone; any call that meets it
switches the state on (`watchDailyLimit` in `app/src/api.ts`), and Try again switches it off. Other
failures keep the screen's own "Couldn't save" message.

The Welcome screen renders the Turnstile widget (invisible unless Cloudflare needs the player to do
something) and enables Continue once it has a token; after a failed registration it asks the widget
for a fresh one, since a token is spent once checked.

Count caps such as 30 suggestions a night (`API_LIMITS.suggestionsPerNight`) use `capReached` in
`worker/src/limits.ts` and answer 409 `cap-reached` (`capReachedResponse`). For suggestions the insert
carries the count itself, and `capReached` then says why it added nothing.

## Request flow

The app calls the Worker directly: `fetch` from `app/src/api.ts` to the Worker's workers.dev origin,
with `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`. Which Worker is set at build time:
`VITE_API_URL` when given (pull request previews get the preview Worker from `deploy.yml`), otherwise
the production Worker in a production build and `http://localhost:8787` in development. The Worker
answers only the origins in its `ALLOWED_ORIGINS` with CORS headers (`security.md`), counts a write
against the client IP's rate limit, refuses a body over 16 KB, authenticates the caller where the
endpoint needs it (counting a write against the player's rate limit too), validates the body, and
reads and writes D1 with prepared statements only.
