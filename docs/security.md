# Security

The controls as built. The threat model and requirements are in `requirements.md`.

## Response headers

Cloudflare Pages sends the headers in `app/public/_headers` (copied to the root of `app/dist` by the
build) on every response, the app shell, assets, the service worker and the deep-link fallback alike.
`app/src/hosting.test.ts` pins each header and directive below.

| Header | Value | Why |
| --- | --- | --- |
| `Content-Security-Policy` | see below | Injected script cannot run or send data anywhere |
| `Referrer-Policy` | `no-referrer` | No URL leaves the app in a `Referer` header |
| `Permissions-Policy` | every listed feature `=()` | Camera, microphone, location, payment, USB, sensors, autoplay, screen capture, passkey sign-in and the Topics API are off. Clipboard writing and Web Share stay on: exporting a plan and sharing a link use them |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` | HTTPS only, for two years |
| `X-Content-Type-Options` | `nosniff` | Files are only run as the type they are served as |
| `X-Frame-Options` | `DENY` | Framing blocked in browsers older than `frame-ancestors` |
| `Cross-Origin-Opener-Policy` | `same-origin` | A page that opens the app gets no handle on its window |
| `Cross-Origin-Resource-Policy` | `same-origin` | Other sites cannot embed the app's files |

The Content-Security-Policy:

| Directive | Sources | Note |
| --- | --- | --- |
| `default-src` | `'none'` | Anything not named below is refused |
| `script-src` | `'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com` | No inline script or `eval`. The service worker is registered from the external `registerSW.js`, and the build emits no inline script. `'wasm-unsafe-eval'` and Turnstile: see below |
| `frame-src` | `https://challenges.cloudflare.com` | Turnstile's challenge frame, and no other frame |
| `style-src` | `'self'` | The build emits one stylesheet and no inline `<style>` or `style=""`. React's `style` prop sets styles through the DOM, which the CSP allows |
| `img-src`, `font-src`, `manifest-src`, `worker-src` | `'self'` | Icons, the web manifest, the service worker, the optimiser's Web Worker |
| `connect-src` | `'self'`, `https://gameseater-api.dmgctrl.workers.dev`, `https://gameseater-api-preview.dmgctrl.workers.dev` | The service worker's precache, and the two API Workers. One `_headers` serves production and previews alike, so both Worker origins are listed; the production build calls only the production Worker and previews only the preview one (`scripts/build.test.ts`), and each Worker's CORS refuses the other's sites |
| `frame-ancestors` | `'none'` | The app cannot be framed (clickjacking) |
| `object-src`, `base-uri`, `form-action` | `'none'` | No plugins, no `<base>` rewriting, no form posts: forms are handled in script |

**`'wasm-unsafe-eval'`** lets the page and its Web Workers compile WebAssembly, and nothing else:
`eval`, `new Function` and string timers stay blocked (that would be `'unsafe-eval'`, which the CSP
does not have and `app/src/hosting.test.ts` refuses). The optimiser needs it: HiGHS is WebAssembly,
and the spec runs the optimiser on the client only, in a Web Worker, so the server never solves
anything. The module it compiles is `highs.wasm`, emitted by the build as a same-origin asset and
fetched under `connect-src 'self'`, so the directive admits no code from anywhere else. Without it,
Chromium refuses with "Compiling or instantiating WebAssembly module violates the following Content
Security policy directive"; `e2e/tables.spec.ts` plans a night in the production build under the
production headers and fails on any CSP violation. The shared Zod schemas run in Zod's `jitless` mode, so Zod
never probes for `new Function` (the probe alone is reported as a violation).

The optimiser dev page (`/dev`, docs/operations.md) is built into pull request previews only, never
production, and validates what is pasted into it with the core input schema (length, count and
character caps) before solving. It renders text through React only.

**Turnstile's `https://challenges.cloudflare.com`** in `script-src` and `frame-src` is the one
third-party script the spec allows, and a deliberate widening. What it admits: scripts and frames
from that one origin, which Cloudflare serves and which already sits in front of the app and the API,
so trusting it adds no new party. What it does not admit: inline script, `eval`, any other origin, or
styles, images and connections from Cloudflare (no `style-src`, `img-src` or `connect-src` entry is
needed: the widget draws inside its frame, and `connect-src` would only be needed for pre-clearance,
which the widget does not use). The script is added by `app/src/turnstile.ts` only when a screen with
the widget (Welcome) mounts, never on other pages. A script from that origin runs with the page's
privileges, including reading the device secret from localStorage; that is the cost Cloudflare's
documented CSP (https://developers.cloudflare.com/turnstile/reference/content-security-policy/)
carries for any site using the widget, accepted because the spec names Turnstile as the control for
scripted sign-ups. Cloudflare's nonce and `strict-dynamic` alternative needs a nonce per response,
which static Pages hosting cannot set. `e2e/onboarding.spec.ts` loads the real widget (with the
always-passes test site key) under the production headers, and the automatic CSP guard fails it on
any violation.

Pages also adds `Access-Control-Allow-Origin: *` to static assets. It is left in place: everything
served is public, no response carries credentials, and `Cross-Origin-Resource-Policy` still stops
other sites embedding the files.

`app/public/_redirects` proxies the deep links `/join` and `/n/*` to the app shell with a 200, so the
URL stays as typed and the client routes it. Pages also falls back to `index.html` for any other
unknown path, because the build has no top-level `404.html`.

## API Worker CORS

The Worker grants cross-origin access only to the origins in its environment's `ALLOWED_ORIGINS` var
in `worker/wrangler.jsonc`. Any other origin gets a response with no `Access-Control-Allow-Origin`,
so the browser withholds it from the page.

| Environment | Allowed origins |
| --- | --- |
| Production | `https://gameseater.pages.dev` |
| Preview | `https://*.gameseater.pages.dev`: exactly one DNS label (letters, digits, inner dashes) before the domain, over HTTPS, with no port. Pages preview and branch-alias URLs have that shape; the bare domain, deeper subdomains and look-alike domains do not match |
| Local | `http://localhost:5173`, `http://localhost:4173` |

Preflights allow the methods `GET`, `POST`, `PUT`, `PATCH`, `DELETE` and the request headers `Content-Type`,
`X-Player-Id`, `X-Player-Secret` and `X-Turnstile-Token`, cached for 10 minutes; requested headers outside that list are
never echoed back. `Access-Control-Allow-Credentials` is never sent: players authenticate with
headers, not cookies. Responses carry `Vary: Origin`. `worker/src/cors.test.ts` and
`worker/src/index.test.ts` pin this for each environment's configuration.

CORS only governs what a browser page may read. It is not access control: scripts outside a browser
can call the API from anywhere, which is why every endpoint authorises the caller itself.

The app's CSP lets the page connect to the two Workers' workers.dev origins and nothing else (see the
CSP table above).

## Player identity and the device secret

How identity works is in `architecture.md`. The controls:

| Control | As built | Pinned by |
| --- | --- | --- |
| 128-bit secret made on the device | 16 bytes from `crypto.getRandomValues`, as 32 lower-case hex digits; the server refuses any other shape | `app/src/player.test.ts`, `packages/core/src/identity.test.ts` |
| Server stores only a hash | SHA-256 of the secret, 64 hex digits, in `players.secret_hash`; the secret is in no column | `worker/src/players.test.ts` |
| Constant-time comparison | the presented secret's digest against the stored one with `crypto.subtle.timingSafeEqual`; an unknown ID is compared against a dummy digest, so it does the same work | `worker/src/identity.ts` |
| Secret only in a header | every request sends it in `X-Player-Secret`, registration included: never a URL, body or cookie; requests omit credentials and the referrer | `app/src/api.test.ts`, `e2e/onboarding.spec.ts` |
| Never echoed | no response body or header carries the secret or its hash, on success or failure | `worker/src/players.test.ts` (every request) |
| Never logged | the Worker logs nothing about a request but, on an unhandled error, its method, route pattern and error name; `wrangler.jsonc` enables no Workers Logs, Logpush or Tail Workers | `worker/src/players.test.ts` (reads the runtime's logs after every request, a failing one included), `worker/src/index.test.ts` |
| Deleted players are gone | Delete me erases the name and the hash, leaves every group and deletes the player's responses; the ID then gets 401 everywhere and cannot be registered again | `worker/src/players.test.ts`, `worker/src/responses.test.ts` |
| Same answer for every failure | unknown ID, deleted player, wrong secret and malformed headers all get 401; acting on another player's ID gets 404 | `worker/src/players.test.ts`, the matrix |

**Why a fast hash is enough.** Slow password hashes (bcrypt, scrypt, Argon2) exist because passwords
are guessable: they make each guess against a stolen hash expensive. The device secret is not chosen
by a person; it is 128 uniformly random bits, so a stolen `secret_hash` would take about 2^128
SHA-256 evaluations to reverse, far beyond any attacker, whatever the hash costs. A slow hash would
add CPU time to every authenticated request (the Workers free plan allows 10 ms of CPU per request)
and protect nothing. SHA-256 comes from Web Crypto, so it adds no dependency. This holds only while
the secret stays random: anything a person chooses, such as recovery codes if they were ever made
memorable, would need a slow hash.

The secret lives in the device's localStorage, readable by any script on the page; the strict CSP
and the absence of raw HTML and third-party scripts are what keep other script off the page. Someone
with the unlocked phone acts as that player (an accepted risk in `requirements.md`).

## Authorisation matrix

Every API endpoint has one row in `matrix` in `worker/src/authMatrix.ts`, the only place rows are
declared. A row names the method and path as registered with Hono, its access (`public` or
`members`), and the status expected for each caller: anonymous, non-member, member, organiser, admin
and removed member. The type requires a status for every caller, so a row cannot leave one out.

- `worker/src/authMatrix.test.ts` runs every row as every caller against the Worker in the local
  Workers runtime, with a local D1 database and the migrations applied. Each caller kind has a setup
  function in `callerSetups` that makes its identity headers and the values for the row's path
  parameters, afresh for every case.
- `worker/src/authMatrixCoverage.test.ts` reads the routes the Worker actually registers
  (`inspectRoutes` from `hono/dev`) and fails naming any method and path with no row, and any row
  whose route does not exist. Only middleware registered with `use` is skipped; a route registered
  with `all` is always reported, because no row can cover every method. The same file checks the
  rows themselves: no route has two rows unless each names its own `variant` (what the request does,
  where who may call it depends on the body), a `public` row expects the same status from every caller,
  a `members` row gives a non-member 404, never 403, and a `self` or `player` row gives an anonymous
  caller 401. Tests on small fixture apps pin each of
  these checks.

Both run in `npm run check`, so CI's `check` job fails on a missing row.

A row's access is `public` (every caller expects the same status), `members` (a non-member gets 404),
`self` (the player acting on themself: each identified caller fills the path's `:playerId` with its
own ID, and an anonymous caller gets 401) or `player` (any registered player; an anonymous caller gets
401). A row can also say what it sends besides the caller's identity (`request`): a JSON body, and
headers that replace the caller's, made afresh for each case. `before` puts the night in the state the row
needs, such as locked with replies.

Every case starts with a new group, made through `POST /groups` by its own admin with a fresh creation
code (`worker/src/groupFixtures.ts`). The caller then fills `:groupId` with that group, and knows its
current join code and an unused creation code of its own:

- **anonymous**: no identity headers.
- **non-member**: a registered player in no group.
- **member**: registered, then joined with the code.
- **organiser**: a plain member who made the night that fills `:nightId`. For every other caller, the
  group's creator made it. The game that fills `:suggestionId` is always the creator's, never the
  caller's.
- **admin**: a member the group's creator made admin; the creator stays admin too.
- **removed member**: joined, then removed by the admin. The code has not been rotated since, so the
  old link still works for them (removal is not a ban).

| Endpoint | Access | Anonymous | Non-member | Member | Organiser | Admin | Removed member |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /health` | public | 200 | 200 | 200 | 200 | 200 | 200 |
| `POST /players` (a new identity in the headers, a passing Turnstile token) | public | 201 | 201 | 201 | 201 | 201 | 201 |
| `PATCH /players/:playerId` (own ID, rename) | self | 401 | 200 | 200 | 200 | 200 | 200 |
| `GET /groups` | player | 401 | 200 | 200 | 200 | 200 | 200 |
| `POST /groups` (own unused creation code, passing token) | player | 401 | 201 | 201 | 201 | 201 | 201 |
| `POST /groups/invite` (the group's current code) | public | 200 | 200 | 200 | 200 | 200 | 200 |
| `POST /groups/join` (the group's current code) | player | 401 | 200 | 200 | 200 | 200 | 200 |
| `GET /groups/:groupId` | members | 401 | 404 | 200 | 200 | 200 | 404 |
| `PATCH /groups/:groupId` (rotate the code) | members | 401 | 404 | 403 | 403 | 200 | 404 |
| `POST /groups/:groupId/leave` | members | 401 | 404 | 204 | 204 | 204 | 404 |
| `GET /nights` | player | 401 | 200 | 200 | 200 | 200 | 200 |
| `POST /groups/:groupId/nights` (set a date) | members | 401 | 404 | 201 | 201 | 201 | 404 |
| `POST /groups/:groupId/nights` (find a date) | members | 401 | 404 | 201 | 201 | 201 | 404 |
| `GET /groups/:groupId/locations` | members | 401 | 404 | 200 | 200 | 200 | 404 |
| `GET /nights/:nightId` | members | 401 | 404 | 200 | 200 | 200 | 404 |
| `PATCH /nights/:nightId` (edit) | members | 401 | 404 | 403 | 200 | 200 | 404 |
| `PATCH /nights/:nightId` (lock) | members | 401 | 404 | 403 | 200 | 200 | 404 |
| `PATCH /nights/:nightId` (unlock) | members | 401 | 404 | 403 | 200 | 200 | 404 |
| `PATCH /nights/:nightId` (cancel while finding a date) | members | 401 | 404 | 403 | 200 | 200 | 404 |
| `PATCH /nights/:nightId` (I can host while finding a date) | members | 401 | 404 | 403 | 200 | 200 | 404 |
| `PATCH /nights/:nightId` (move the time zone of a night finding a date) | members | 401 | 404 | 403 | 200 | 200 | 404 |
| `PUT /nights/:nightId/date-options` | members | 401 | 404 | 403 | 200 | 200 | 404 |
| `PUT /nights/:nightId/my-date-answers` (answer) | members | 401 | 404 | 200 | 200 | 200 | 404 |
| `PUT /nights/:nightId/my-date-answers` (I can host) | members | 401 | 404 | 200 | 200 | 200 | 404 |
| `POST /nights/:nightId/pick-date` | members | 401 | 404 | 403 | 200 | 200 | 404 |
| `DELETE /nights/:nightId` | members | 401 | 404 | 403 | 403 | 204 | 404 |
| `POST /nights/:nightId/suggestions` | members | 401 | 404 | 201 | 201 | 201 | 404 |
| `GET /groups/:groupId/games` | members | 401 | 404 | 200 | 200 | 200 | 404 |
| `PATCH /suggestions/:suggestionId` (edit someone else's game) | members | 401 | 404 | 403 | 403 | 403 | 404 |
| `PATCH /suggestions/:suggestionId` (withdraw someone else's game) | members | 401 | 404 | 403 | 403 | 200 | 404 |
| `GET /nights/:nightId/my-response` | members | 401 | 404 | 200 | 200 | 200 | 404 |
| `PUT /nights/:nightId/my-response` | members | 401 | 404 | 200 | 200 | 200 | 404 |
| `GET /nights/:nightId/responses` | members | 401 | 404 | 403 | 200 | 200 | 404 |
| `GET /nights/:nightId/plan` | members | 401 | 404 | 200 | 200 | 200 | 404 |
| `GET /nights/:nightId/plans` | members | 401 | 404 | 403 | 200 | 200 | 404 |
| `POST /nights/:nightId/plans` (draft) | members | 401 | 404 | 403 | 201 | 201 | 404 |
| `POST /nights/:nightId/plans` (publish) | members | 401 | 404 | 403 | 201 | 201 | 404 |

A member who is not an admin gets 403 from `PATCH /groups/:groupId`, and from changing a night they
do not manage: they can already see the group and the night, so 403 reveals nothing. Likewise only the
player who suggested a game can edit it, and only they or a group admin can withdraw it (FR-GS-4): any
other member, the night's organiser included, gets 403. The caller's role is read from the database for
every request. A withdrawal does not record who made it. `GET /nights`
names no group, so it has no 404: it lists only the nights of groups the caller is in now, which is an
empty list for a non-member.

`worker/src/players.test.ts` covers what the matrix cannot: another player's ID gets 404, a wrong
secret 401, a deleted player 401, an ID registered with another secret 409, and a missing or failing
Turnstile token 403. `worker/src/groups.test.ts` does the same for groups: a reused creation code, a
code never issued, a wrong join code, a code from another group, a rotated code, and a removed
member's old code after rotation are all refused; the 11th code check a minute from one IP gets 429.
`worker/src/nights.test.ts` checks that one group's nights and locations never reach another group's
members, in the lists, by ID or as suggestions. `worker/src/suggestions.test.ts` covers the suggester,
who can change their game, and a suggester who has left the group, another group's game and an unknown
one, which all get 404. It also checks that being an admin of another group, or having once been an admin
of this one, gives no right to withdraw, and that one group's game names are never offered in another.

**Rankings are private** (FR-RP-6, NFR-5). `my-response` takes no player ID, so it can only be the
caller's own. Everyone's rankings go to the night's organiser and the group's admins: any other member
gets 403, someone who was once an admin included. The night every member reads carries the names of those who said
Yes or Maybe, a count of those who said No, and counts for each game. `worker/src/responses.test.ts` reads
that answer as each kind of member, admins included, and finds no rank, no player ID and no name of anyone who declined. The
counts can still give a ranking away in a very small group: if one player has replied, "Ranked by 1" is
theirs, though never in what order.

**Date answers are counted, not named** (FR-DP-4). While a night is finding a date, every member sees per
option how many said Yes and Maybe and how many marked it Best for me, and their own answers only.
`my-date-answers` takes no player ID either. `worker/src/datePolls.test.ts` reads the night as another
member and finds no name of anyone who answered. As with rankings, a count of 1 in a small group can
give an answer away.

**Who can host is named only to whoever picks** (FR-DP-10). While a poll takes I can host, every member
sees per option how many can host, and whether they are one; only the night's organiser and the group's
admins get the names (`hostNames`), since they choose the venue. `dateOptionTallies` adds the names only
when the Worker asks it to, which it does for those two roles alone. `worker/src/datePolls.test.ts`
reads the night, the answer to a save and the night list as plain members and finds no host's name, and
reads the night as the organiser and as an admin and finds them. A host's name in the location after a
pick is what the organiser chose to write there, as any location is.

**Members see a published plan, never how it was made** (FR-TP-7, `architecture.md`, Table plans). The plan
endpoint for members builds its answer from named fields, so no rank, pick, score, player ID or draft can
reach it, and `worker/src/plans.test.ts` reads every answer a member can get, before and after a draft and a
published plan, and finds none. The night does not say that a draft exists, even to those who may make one.
The one thing a plan tells of a response beyond Yes or Maybe is who is teaching. Seeing a name at a table is
not a ranking, though in a small group a member may guess. The Worker trusts nothing in a saved plan but who
sits where: it works out the score and warnings itself, and refuses players who are not coming and games not
on the night.

**Members are told only of their own missing seat.** A player who said Yes or Maybe and has no seat in the
published plan is told so on the night. The app works it out from the caller's own reply and table, so no
answer to a member lists who has no seat, and nothing says why. A member can still compare the names coming,
which every member sees, with the names at the tables.

**The shared text tells one thing more than members see.** The text an organiser shares is built from the
members' published plan (`planExportText`), so it carries no rank, pick, score or warning but "No teacher".
It also names those coming who have no seat, Yes players then Maybes in the order they joined the group,
which says nothing of a ranking. Only those who manage the night are given what that line is made from; the
others read it if the text is shared with them. Its link is the night's `/n/<nightId>`, no secret: only members can open
it. `updatedPlan` says only whether published versions differed, nothing of a draft, and is sent to those
who manage the night alone. `packages/core/src/planExport.test.ts` pins the text; the organiser's copy is
whatever they then paste, which is theirs to share.

## Nights and retention

A night's share link carries only its ID, which grants nothing: membership is checked on every request.
The app takes the ID out of the address bar as soon as it has read it.

A location is free text that every member of the group can read, so the form says "Don't enter a home
address." It is capped at 200 characters and limited to letters, numbers, punctuation and spaces. A
game's name has the same cap and also allows currency signs and `+ = ° ™ ® ©`: no angle brackets,
control characters or emoji.

A withdrawn game's row is kept until its night goes (`architecture.md`, Game suggestions). The API never
returns it, and answers 404 for it to everyone but its suggester and the group's admins, whose repeated
withdrawal answers with the night.

Nights, and every row that refers to them, are deleted 3 months after they start, whether or not they
were cancelled, by a daily scheduled run (`operations.md`, Purging old nights). A group admin can
delete one sooner.

## Group codes

| Code | Made by | Stored | Sent |
| --- | --- | --- | --- |
| Creation code | `scripts/creation-code.mjs`, run by the owner: 16 characters from Node's `randomBytes` | SHA-256 in `creation_codes`; redeeming it records the player and group in the same transaction that makes the group, so it can never make a second | Printed once to the owner's terminal; typed into S14; sent in the `POST /groups` body |
| Join code | The Worker, `crypto.getRandomValues`: 16 characters, on creation and on each rotation | SHA-256 in `groups.join_code_hash`; rotating replaces it, so every older link fails | In the `POST /groups` or rotation answer, the only time the server sends it; in the link's fragment (`#c=`), never its path or query; in request bodies, never a URL |

Both are 16 characters of the 32-letter base32 alphabet, 80 random bits (the spec asks for 60); `% 32`
on a random byte has no bias since 256 is a multiple of 32. A fast hash is enough for 80 random bits,
as for the device secret. Codes are looked up by their hash in an indexed column rather than compared
in constant time: timing could at most reveal how much of a hash matched, which says nothing useful
about a random code. No code is logged: the error handler logs only the route and the error's name.

Guessing is held off by the `JOIN_LIMIT` binding: 10 code checks a minute per client IP across
`POST /groups/invite` and `POST /groups/join`, whether the code is right or not (the binding counts
every call). With 80 bits that is far beyond reach even with the deployed limit's loose counting. A
creation code needs a Turnstile token and an identity, and counts against the per-player write limit.

`POST /groups/invite` answers anyone holding a current code, identity or not, with the group's name
and members' names, so a new player's name can be checked against them before they register. Anyone
holding the code can join and see the same, so it reveals nothing more than the link already grants.

Removal is not a ban (FR-GR-4): to keep someone out, the admin removes them and rotates the code.

The Worker tests start the Worker through `worker/src/testWorker.ts`, which gives each request its own
client IP (so the per-IP limit bites only where a test means it to) and stands a fake Siteverify on
localhost that answers as Siteverify does for Cloudflare's always-passes test secret.

## Turnstile

`verifyTurnstile` in `worker/src/turnstile.ts` checks a Turnstile token with Cloudflare's Siteverify,
using the Worker secret `TURNSTILE_SECRET_KEY` and, when known, the visitor's IP. The spec puts the
check on player and group creation. `POST /players` calls it through `refuseWithoutTurnstile`, which
reads the token from the `X-Turnstile-Token` header and answers 403 `turnstile` unless it passes; it
runs once the identity and body are known to be valid, since checking spends the token. Group
creation uses the same function. It fails closed, and `worker/src/turnstile.test.ts` pins each case:

| Case | Result |
| --- | --- |
| Secret unset or empty | fail, Siteverify not called |
| Token missing, empty or not a string | fail, Siteverify not called |
| Token longer than 2,048 characters (the most Turnstile issues) | fail, Siteverify not called |
| Network error, or no answer within 10 seconds | fail |
| Any HTTP status but 200, whatever the body says | fail |
| Body that is not a JSON object, or whose `success` is not exactly `true` or `false` | fail |
| `success: false` | fail, with Siteverify's error codes |
| HTTP 200 with `success: true` | pass, with the answer's `hostname` and `action` |

A pass from `verifyTurnstile` does not check the hostname; `refuseWithoutTurnstile` does
(`hostnameAccepted`): the site the token was solved on must be one of the environment's
`ALLOWED_ORIGINS`, by the same rule CORS uses, so a production token is refused by the preview Worker
and the other way round, and a token from a widget on another site is refused. Under one of
Cloudflare's test secrets, Siteverify always reports `example.com`, which is then the only hostname
accepted. The action is not checked: one widget serves both creation screens. Tokens are single-use,
and Siteverify refuses a replayed one (`timeout-or-duplicate`).

The Worker tests point the check at a fake Siteverify through the `TURNSTILE_SITEVERIFY_URL` var,
which only the test harness sets. No environment in `wrangler.jsonc` may set it, and
`worker/src/index.test.ts` fails if one does.

The tests also run against the real Siteverify with Cloudflare's test secrets (always passes, always
fails, token already spent) and an unknown secret. Test secrets accept only the dummy token from test
site keys and real secrets refuse it, so the test keys used locally and in CI cannot get past a
deployed Worker. The app's build falls back to the test site key only outside a production build.

The widget is on the Welcome screen, in `interaction-only` appearance: invisible unless Cloudflare
needs the player to do something. Continue stays disabled until it has a token, and if the script
cannot load, the build has no site key, or the widget gives up, the screen says it couldn't check
the device. The CSP review is above.

## Write limits

The free plan cannot run up a bill, only stop (requirements.md), so these limits are about keeping
gameSeater available: a script that writes in a loop should not use up D1's daily allowance for
everyone.

| Limit | As built | Pinned by |
| --- | --- | --- |
| Request body | 16 KB (`API_LIMITS.bodyBytes` in `packages/core/src/limits.ts`) on every route, checked before anything reads the body: by `Content-Length` when sent, otherwise by counting as it streams in. Over it: 413 `too-large` | `worker/src/limits.test.ts` (16 KB + 1 refused, a 16 KB body read, chunked bodies counted) |
| Writes per client IP | 60 a minute per `CF-Connecting-IP` (set by Cloudflare, not by the client), every POST, PUT, PATCH and DELETE, before the body is read; reads are not counted. Over it: 429 `rate-limited`, `Retry-After: 60` | `worker/src/limits.test.ts`, and `worker/src/index.test.ts` in each environment's configuration |
| Invite code checks | 10 a minute per client IP (`JOIN_LIMIT`) across `POST /groups/invite` and `POST /groups/join`, before the code is looked up. Over it: 429 as above | `worker/src/groups.test.ts` (the 11th check refused) |
| Writes per player | 20 a minute per authenticated player, counted in `requirePlayer` after the secret is checked, so a stranger who knows a player's ID cannot use up that player's limit. Over it: 429 as above | `worker/src/limits.test.ts` |
| Suggestions per night | 30 (`API_LIMITS.suggestionsPerNight`), counted inside the insert statement of `POST /nights/:nightId/suggestions`, so requests racing for the last place cannot pass it; over it: 409 `cap-reached`, through `capReached` in `worker/src/limits.ts`. Withdrawn games do not count | `worker/src/suggestions.test.ts` (the 31st refused, and eight at once for the 30th place), `worker/src/limits.test.ts` (the helper) |
| Date options per night | 2 to 8 (`DATE_POLL_LIMITS`), held by the request schema: every request that sets options sends the whole list, so no count is kept apart from it; a member's answers are at most one per option | `packages/core/src/datePolls.test.ts` |
| Plans per night | A plan names at most 30 tables and 60 players, each once, and fits the 16 KB body with room to spare. A night keeps its last 20 versions and the two latest published ones (`PLAN_LIMITS` in `packages/core/src/plans.ts`), so saving in a loop does not grow the database | `packages/core/src/plans.test.ts`, `worker/src/plans.test.ts` |
| Text fields | 200 characters (`API_LIMITS.textFieldMax`) unless a field has a tighter cap of its own (display names: 24). Free-text fields take their cap from it in their `packages/core` schema | `packages/core/src/limits.test.ts`, and each schema's tests |
| D1's daily limit | When D1 refuses a query because the free plan's rows read or written for the day are used up, the Worker answers 503 `daily-limit` with `Retry-After` until midnight UTC, and the app shows "gameSeater is resting" with the reset time in the viewer's zone | `worker/src/errors.test.ts` (D1's documented messages), `app/src/App.test.tsx`, `e2e/onboarding.spec.ts` |

**Why the Workers Rate Limiting binding.** The rate limits use three `ratelimits` bindings in
`worker/wrangler.jsonc` (`IP_WRITE_LIMIT`, `PLAYER_WRITE_LIMIT`, `JOIN_LIMIT`), each environment with its own
namespace IDs so no counters are shared. The alternatives cost more of what the limits protect: a
counter in D1 would spend D1 rows written on every request, the very allowance an attacker would be
trying to use up, and a Durable Object adds requests and storage to another metered service.
No charge for the binding appears in Cloudflare's Workers pricing, and a call to it is part of a
Worker request that is already counted. Its counts are approximate: kept per Cloudflare location and eventually consistent,
and in practice loose. Measured against the deployed preview Worker from one IP (London): about 210
writes sent one after another over roughly a minute were all let through, and of 400 sent 20 at a
time, 8 were refused with 429. Locally, and in the tests, the count is exact, in fixed windows aligned
to the wall clock (each minute starts a new count), so a test that fills a limit runs its requests
through `inOneLimitWindow` in `worker/src/testWorker.ts`, which waits for a fresh window when the
current one is nearly over and fails if the burst still crossed a boundary. So the deployed limit
stops a sustained flood from one IP or player, not a few hundred writes; it is a speed bump, and the
other controls below carry the rest. A strict count would need a Durable Object per key, which adds
requests and storage on another metered service. Only 10 and 60 second periods exist, so the limits bound bursts,
not daily totals. Even counted exactly, the limits above allow one IP 86,400 writes a day, close to
D1's 100,000 rows written, so the per-minute limits alone do not protect the daily allowance against a
determined script: Turnstile on player and group creation stops scripts making identities cheaply,
the per-player limit holds each identity to 20 writes a minute, and the daily limit failing closed
(no bill, back at midnight UTC) is the backstop. Expected use (requirements.md: about 40 players, a
few nights a week, under 5,000 writes on a busy night) stays far below every limit; a group on one
venue's Wi-Fi shares an IP, and 60 writes a minute leaves room for a table of players saving at once.

## Supply chain and secrets

- **Dependabot** (`.github/dependabot.yml`) checks npm (the root lockfile covers every workspace) and
  GitHub Actions every Monday. A release must be 7 days old before it is proposed, matching the
  `min-release-age=7` cooldown used for local installs. Minor and patch updates arrive as one grouped PR
  per ecosystem; each major update is its own PR.
- **Dependabot security updates** are on, so a known-vulnerable dependency gets a PR outside the weekly
  schedule.
- **Secret scanning and push protection** are on for the repository (a repository setting, not a file).
  A push containing a recognised secret is rejected.
- **CodeQL code scanning** runs with GitHub's default setup (a repository setting, not a workflow
  file): the default query suite over JavaScript/TypeScript and the GitHub Actions workflows, on every
  pull request, on pushes to `main` and weekly. Findings appear under the repository's Security tab.
- GitHub Actions are pinned to commit SHAs and every workflow declares least-privilege `permissions:`.
- The Turnstile secret key is a Worker secret, set on each Worker in Cloudflare and held nowhere in
  GitHub; locally it is Cloudflare's test secret in the gitignored `worker/.dev.vars`.
- The Cloudflare API token is a secret of the `preview` and `production` GitHub environments, not of
  the repository, so only the deploy jobs can read it, and a production deploy waits for the
  repository owner's approval. Its permissions are in `docs/operations.md`. gameSeater shares its
  Cloudflare account with other projects, and Cloudflare scopes D1 and Pages permissions to a whole
  account, so the token can also reach those projects' databases and Pages projects (see Accepted
  risks).

## Accepted risks

| Risk | Why it is accepted | Revisit when |
| --- | --- | --- |
| Dependabot alerts for `minimatch` (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4) and `glob` (GHSA-c6wh-w8c3-cv3g), all medium | Development-only: they arrive through `vite-plugin-pwa`'s `workbox-build` (`glob` 11, and `filelist` via `ejs` and `jake`), which runs at build time over the repository's own files and never ships to users. Dependabot cannot update them because those packages pin conflicting ranges. The alerts are dismissed as tolerable risk. | `vite-plugin-pwa` or `workbox-build` moves to fixed versions, or either package reaches code that runs in the app or the Worker |
| The deploy token (`gameSeater-deploy`) can edit every D1 database and Pages project in the shared Cloudflare account, not only gameSeater's | The account is shared by the repository owner's decision. Cloudflare cannot narrow D1 or Pages permissions below the account. Workers are narrowed: the token edits only `gameseater-api` and `gameseater-api-preview`, and is refused (403) for the account's other Workers. It has no other permissions: no zones are visible to it and user endpoints are refused (403). It lives only in the `preview` and `production` GitHub environments, so only deploy jobs read it, and production deploys wait for the owner's approval. It expires on 2027-12-20. | gameSeater moves to an account of its own, or Cloudflare offers per-database or per-project token scopes |
