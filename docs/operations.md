# Operations

Environments, deploys, migrations, secrets and how to check them.

## Environments

| Environment | Front end | API Worker | D1 database | Deployed from |
| --- | --- | --- | --- | --- |
| Production | https://gameseater.pages.dev | `gameseater-api` on workers.dev | `gameseater-production` | every push to `main`, after a reviewer approves |
| Preview | `https://<hash>.gameseater.pages.dev`, plus a branch alias | `gameseater-api-preview` on workers.dev, shared by every PR | `gameseater-preview` | every pull request from a branch of this repository |
| Local | http://localhost:5173 (`npm run dev`), http://localhost:4173 (`npm run preview`) | `wrangler dev` in `worker/` | a local SQLite file under `worker/.wrangler/` | the working tree |

The front end is the Cloudflare Pages project `gameseater`, a direct-upload project (Pages does not
build it; GitHub Actions does) with `main` as its production branch.

The API Worker is configured in `worker/wrangler.jsonc`. Its top level is local development and tests
only and is never deployed; `preview` and `production` are Wrangler environments, each with its own
Worker name, D1 database and `ALLOWED_ORIGINS` (see `docs/security.md`). Version preview URLs are off
in both, because they would serve new code against the environment's real database.

Each deployed environment is also a GitHub environment of the same name (Settings, Environments).
`production` needs approval from the repository owner and only accepts deployments from `main`;
`preview` has no reviewer.

## Deploys

`.github/workflows/deploy.yml` runs on every pull request and every push to `main`, with two jobs in
the GitHub environment being deployed:

- **pages** builds the app with `npm run build` and uploads `app/dist` with `wrangler pages deploy`.
  On a pull request the build sets `VITE_DEV_PAGE=true`, which adds the optimiser dev page (below);
  production builds never do. It also sets `VITE_API_URL`, the API Worker the app calls: the preview
  Worker for a pull request, the production Worker for `main` (a production build without it falls
  back to the production Worker). On a pull request, a second job with `pull-requests: write` posts the
  preview URL on the PR and updates that comment on later pushes.
- **worker** applies the D1 migrations (`wrangler d1 migrations apply DB --remote --env <env>`), then
  deploys the Worker (`wrangler deploy --env <env>`), then calls `/health` on its workers.dev URL and
  fails if it does not answer. It refuses to run while `worker/wrangler.jsonc` still has a
  `REPLACE_WITH_` placeholder. PR deploys of the shared preview Worker queue rather than run at once.

Wrangler is the version in the lockfile (a devDependency of `worker`), run with `npx --no-install`.

The deploy is separate from CI and is not a required check: `check` in `ci.yml` is the merge gate, and
`main` only takes commits that passed it. Both jobs are skipped while the repository variable
`CLOUDFLARE_ACCOUNT_ID` is unset, so no production run waits for approval before Cloudflare is set
up. When the token is not available to a run (it is not set, the PR comes from a fork, or Dependabot
opened it), each job skips with a "deploy skipped" notice and succeeds.

## The optimiser dev page

`/dev` on a preview deploy is a page for checking the optimiser by hand: paste an input as JSON (or
load the seeded 30 players x 15 games benchmark, with 8 Maybes), solve it, and read the plan, the
score terms, the warnings and the time of every solve. It solves in the app's own Web Worker,
and the first solve includes loading HiGHS, so the second solve's time is the one to compare with the
spec's target of under 2 s on a mid-range phone.

- On a pull request's preview: `https://<hash>.gameseater.pages.dev/dev`, the URL the deploy posts on
  the PR with `/dev` added. The branch alias (`https://<branch>.gameseater.pages.dev/dev`) points at
  the branch's latest preview.
- Preview deployments stay in the Pages project after their PR merges, so an old PR's URL keeps
  working; any open PR's preview has the page too.
- Locally, `npm run dev` serves it at http://localhost:5173/dev.html.
- In production it does not exist: `/dev` there is the app shell. `scripts/build.test.ts` builds the
  app both ways and checks that the production output has no dev page and no chunk of it.

## Migrations

D1 migrations are the numbered SQL files in `worker/migrations/` (`0001_baseline.sql`, and so on),
applied in order and recorded in each database's `d1_migrations` table. `0001_baseline.sql` creates no
tables; the later ones create the app's. The data model is in `docs/architecture.md`.

- Add one with `npx wrangler d1 migrations create DB <name>` in `worker/`, and never edit one that has
  been applied anywhere.
- The Worker tests apply every migration to a fresh local database for each environment, so a
  migration that fails to apply fails `npm run check`.
- Apply them locally with `npx wrangler d1 migrations apply DB --local` in `worker/`; `npm run dev` and
  `npm run seed` do it first.
- The deploy applies them to the environment's remote database before deploying the Worker, so a
  deployed Worker never runs ahead of its schema. Keep each migration additive, so the Worker still
  running during the deploy keeps working; remove a column or table only in a later migration, once
  no deployed code uses it.
- PR deploys apply a branch's migrations to the shared preview database before the PR merges. If a
  branch's migration is abandoned, the preview database keeps it: recreate that database (it holds
  only test data) rather than writing a migration to undo it.

## Purging old nights

A Cron Trigger runs each Worker's `scheduled` handler once a day at 03:17 UTC
(`triggers.crons` in `worker/wrangler.jsonc`, `17 3 * * *`; preview and production inherit it, and
`wrangler deploy` sets it). The handler deletes every night that is due, with the rows that refer to it
(`purgeNights` in `worker/src/nights.ts`).

- **When a night is due**: the moment 3 calendar months have passed since its start, with both times
  read in UTC, whatever zone the night was made in. A night that started on 15 March at 19:00 UTC is due
  on 15 June at 19:00:00.000 UTC: a run at that instant deletes it, a run a millisecond earlier does not.
- **When the day does not exist**: it is due as the next month begins. One that started on 30 November
  is due on 1 March at 00:00 UTC, so no night goes before its 3 months are up.
- **A night with no date** (still finding one, or cancelled before a date was picked) is due 3 months
  after its latest date option, by the same rule.
- **When it goes**: at the first daily run after it is due, so up to a day later. "Now" is the time the
  run was scheduled for. A missed run needs nothing: the next one deletes everything due.

To check it, the dashboard lists each Worker's trigger under Settings, Trigger Events, with its past
runs. To count what is due and still there (0 just after a run), in `worker/`:

```sh
npx wrangler d1 execute DB --env production --remote \
  --command "SELECT COUNT(*) FROM nights WHERE starts_at_utc < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-3 months', '-1 day')"
```

Locally, `npx wrangler dev --test-scheduled` in `worker/` runs the handler on a request to
`/__scheduled?cron=17+3+*+*+*`.

The Workers free plan allows 5 Cron Triggers for the whole account, which gameSeater shares with other
projects. gameSeater uses two, one for each deployed Worker.

## Local development and seeding

`npm run dev` (`scripts/dev.mjs`) applies the local migrations, then runs Vite on port 5173 and
`wrangler dev` on port 8787 with the top-level (local) environment and its local D1 database, stored
under `worker/.wrangler/`. The app calls the Worker directly at `http://localhost:8787`: the local
`ALLOWED_ORIGINS` already lists the Vite origin, so there is no dev proxy. (The dev server sends no
CSP; the deployed `connect-src` names the two deployed Workers.) `APP_PORT` and `WORKER_PORT` move the
ports, but the app's origin must stay in `ALLOWED_ORIGINS`, and the app always calls port 8787 unless
`VITE_API_URL` says otherwise.

`npm run seed` (`scripts/seed.mjs`) applies the migrations, then runs each `worker/seeds/*.sql` in name
order against the local database. It is local only: it always passes `--local` to Wrangler and refuses
every argument other than `--persist-to` and `--seeds` (so `--remote` and `--env` are errors). Seed files
are idempotent (`CREATE ... IF NOT EXISTS`, `INSERT OR REPLACE`), so it is safe to run repeatedly.

`0001_players.sql` loads twelve local dev players. Player n (01 to 12) has the ID
`00000000-0000-4000-8000-0000000000nn` and the test secret `5eed`, 26 zeros, then `nn`, so a request
with those two headers acts as that player against the local Worker (an example is in the file).
The secrets are public test values and exist only in local databases.

`0002_groups.sql` loads two groups of those players: Thursday Games (`...000000000101`, nine members,
admins Jim B and Priya R, join code `seedthursdaygame`) and Sunday Boardgamers (`...000000000102`, six
members, admin Hana J, join code `seedsundaygames2`), plus one unused creation code,
`seedcreationcode`, which seeding again makes unused again. The local invite links are in the file.
These codes too are public test values for local databases only.

`0003_nights.sql` loads one night (`...000000000201`) in Thursday Games, organised by Jim B at The Dice
Box. It is always upcoming: it starts at 19:00 UTC on the first Thursday after the day the seed is run.
Seeding again unlocks it and deletes its plans.

`0004_suggestions.sql` loads the six games the night design shows for that night, suggested by five of
its group's members (Jim B suggested Brass: Birmingham and Codenames). Seeding again restores any that
were edited or withdrawn.

`0005_responses.sql` loads a response to that night from each of the nine members: six Yes, two Maybe and
one No (Gus L), with rankings that give each game the "Ranked by" count the night design shows. Seeding again
puts them back.

To use the app as one of them, set the player in the browser's localStorage under
`gameseater.player`, for example
`{"id":"00000000-0000-4000-8000-000000000002","secret":"5eed0000000000000000000000000002","displayName":"Sam K","registered":true}`,
and reload.

## End-to-end tests

`npm run e2e` runs Playwright (`playwright.config.ts`, tests in `e2e/`) in Chromium on a Pixel 7
viewport. It builds the app twice and starts three servers itself: `wrangler pages dev app/dist` on
port 8788, which applies `app/public/_headers` as Cloudflare Pages does (`vite preview` does not);
the preview build (`VITE_DEV_PAGE=true`, into `app/dist-preview`) the same way on port 8790, for the
dev page test; and `wrangler dev` on port 8789 with local D1 and the migrations applied. A running `npm run dev` or
`npm run preview` is left alone. Locally, servers already running on those ports are reused.

Every test imports `test` from `e2e/fixtures.ts`, which fails any test whose page raises a
`securitypolicyviolation` event or logs a Content Security Policy console error, so a new page test is
covered with no setup. `e2e/csp.spec.ts` keeps that guard honest: it injects an inline script and passes
only because the guard turned the test red. The smoke test also asserts the page is served with the
production CSP, so the check cannot pass against a server that sends none.

The production build calls the production Worker's origin, the only API origin its CSP allows besides
the preview Worker's, so a page test cannot reach the local Worker. Page tests answer every request to a
`workers.dev` origin inside Playwright instead (none leaves the machine), and check what the page sent;
the Worker's side is tested in `worker/src`. `e2e/fakeWorker.ts` is the stand-in the night and response
tests share: it remembers the nights, games and response the page saves.

`npm run check` does not run e2e: it needs a browser and system libraries, and it is slower. CI runs
`npm run e2e` as the last steps of the `check` job, so the required status check covers it. A failed run
uploads `test-results/` (traces) as the `playwright-traces` artifact.

First run on a machine: `npx playwright install chromium` downloads the browser. On WSL2 or a bare
Linux install the browser also needs system libraries, which need root:
`sudo npx playwright install-deps chromium` (or `npx playwright install --with-deps chromium`, which
runs sudo itself).

## Setting up Cloudflare

Done once, by the account owner, in the Cloudflare account that holds gameSeater:

1. Create the databases: in `worker/`, `npx wrangler d1 create gameseater-preview` and
   `npx wrangler d1 create gameseater-production`. Each prints a `database_id`, which goes in that
   environment's `d1_databases` entry in `worker/wrangler.jsonc`, by pull request. Database IDs are not
   secret. Both databases exist (region WEUR) and their IDs are in `wrangler.jsonc`; recreating one
   means a new ID in the same place.
2. Create the Pages project `gameseater` (direct upload, production branch `main`).
3. Create the API token and set the secret and variable below.
4. Merge, or re-run the latest deploy on `main`, and approve the `production` deployment.
5. Create the Turnstile widget (see below).

## Turnstile

Player and group creation are protected by Cloudflare Turnstile (free). One widget, in Managed mode,
covers both deployed environments: its one hostname, `gameseater.pages.dev`, also authorises every
subdomain, so Pages previews are covered (the hostname field takes no wildcards). Local development
uses the test keys, so `localhost` is not added. Its site key is public; its secret key is a Worker secret.

Done once, by the account owner:

1. In the Cloudflare dashboard, Turnstile, Add widget: name `gameSeater`, hostname
   `gameseater.pages.dev`, mode Managed, no pre-clearance. Note the site key and secret key.
2. Set the secret on both Workers, typing it at the prompt (never on the command line), in `worker/`:
   `npx wrangler secret put TURNSTILE_SECRET_KEY --env preview`, then the same with
   `--env production`. Check with `npx wrangler secret list --env <env>` (names only).
3. Set the site key as the repository variable `TURNSTILE_SITE_KEY` (Settings, Secrets and
   variables, Actions, Variables). The production build reads it as `VITE_TURNSTILE_SITE_KEY`.

Locally and in CI, Cloudflare's published test keys are used
(https://developers.cloudflare.com/turnstile/troubleshooting/testing/). Test secrets accept only the
dummy token that test site keys produce, and real secrets refuse that token, so test keys cannot get
past a deployed Worker.

| Key | Value | Where |
| --- | --- | --- |
| Site key, always passes | `1x00000000000000000000AA` | the app's default outside a production build (`app/src/turnstile.ts`) |
| Secret, always passes | `1x0000000000000000000000000000000AA` | `worker/.dev.vars.example`; Worker tests |
| Secret, always fails | `2x0000000000000000000000000000000AA` | Worker tests |
| Secret, token already spent | `3x0000000000000000000000000000000AA` | Worker tests |

`worker/src/turnstile.test.ts` calls the real Siteverify with the test secrets; no secret is
involved. These live tests are optional so that a Cloudflare outage cannot block a merge: a probe
in `worker/src/liveSiteverify.globalSetup.ts` skips them when `challenges.cloudflare.com` cannot be
reached within 5 seconds or answers HTTP 5xx, and when `TURNSTILE_LIVE=skip` is set. A skip is
flagged as `Live Siteverify tests SKIPPED: <reason>` in the output and, in CI, as a warning
annotation on the run. When Siteverify does answer, a wrong answer still fails `check`.

The Worker reads the secret as `env.TURNSTILE_SECRET_KEY`. `worker/wrangler.jsonc` names it in
`secrets.required` at the top level (local runs and tests), which keeps the generated types the same
with or without a local `.dev.vars`, and in `preview` and `production`, where `wrangler deploy`
refuses to run until the secret is set on that Worker. The Worker tests set the always-passes test
secret themselves and answer Siteverify locally (`worker/src/testWorker.ts`).

`deploy.yml` passes the `TURNSTILE_SITE_KEY` variable to every build as `VITE_TURNSTILE_SITE_KEY`, so
production and previews render the real widget. A production build with no `VITE_TURNSTILE_SITE_KEY`
has no site key at all rather than the test key, and its Welcome screen says it cannot check the
device. The e2e builds use the always-passes test site key (`playwright.config.ts`). `npm run dev`
uses the test site key and the test secret, so registering locally calls Cloudflare's Siteverify and
needs a connection.

## Group creation codes

A group can only be made with a single-use creation code, which the owner issues from a terminal; there
is no admin screen. Sign Wrangler in once as the Cloudflare account owner (`npx wrangler login` in
`worker/`), then from the repo root:

```sh
npm run creation-code -- --env production       # or --env preview, or --local
```

`scripts/creation-code.mjs` makes 16 random characters, stores only their SHA-256 in the chosen
database's `creation_codes` table (`wrangler d1 execute --remote`), and prints the code once, in groups
of four (`abcd-efgh-2345-67ab`). Wrangler's own output goes to stderr, so stdout holds only the code.
Send the code to the person who will make the group and do not keep it: it is not stored anywhere
else, it works once, and the case, spaces and hyphens do not matter when it is typed. Never put a code
in the repo, an issue or a log.

To see which codes are unused (by date only), or to withdraw one that was sent by mistake, in `worker/`:

```sh
npx wrangler d1 execute DB --env production --remote \
  --command "SELECT created_at, used_at, group_id FROM creation_codes ORDER BY created_at"
npx wrangler d1 execute DB --env production --remote \
  --command "DELETE FROM creation_codes WHERE used_at IS NULL AND created_at = '<created_at from above>'"
```

## Rate limits

The Worker's write rate limits are `ratelimits` bindings in `worker/wrangler.jsonc`, one pair per
environment; what they limit and why is in `security.md`. Each has a `namespace_id`, an integer of
our choosing that must be unique within the Cloudflare account (other projects in the account must
not reuse these):

| Environment | `IP_WRITE_LIMIT` | `PLAYER_WRITE_LIMIT` | `JOIN_LIMIT` |
| --- | --- | --- | --- |
| Local and tests | `37001` | `37002` | `37003` |
| Preview | `37011` | `37012` | `37013` |
| Production | `37021` | `37022` | `37023` |

Changing a limit is a change to `wrangler.jsonc` and takes effect with the next Worker deploy. Locally,
Wrangler counts each key per minute the same way.

## Secrets and variables

Names only; the values live in GitHub (Settings, Secrets and variables, Actions, and Settings,
Environments), apart from Worker secrets, which live on the Worker in Cloudflare.

| Name | Kind | Holds | Used by |
| --- | --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | secret in the `preview` and `production` environments | A Cloudflare API token, permissions below | `deploy.yml` |
| `CLOUDFLARE_ACCOUNT_ID` | repository variable | The Cloudflare account ID (not secret); setting it switches the deploy jobs on | `deploy.yml` |
| `TURNSTILE_SECRET_KEY` | Worker secret on `gameseater-api-preview` and `gameseater-api` (set with `wrangler secret put`, not in GitHub); `worker/.dev.vars` locally | The Turnstile widget's secret key | `worker/src/turnstile.ts` |
| `TURNSTILE_SITE_KEY` | repository variable | The Turnstile widget's site key (public), built in as `VITE_TURNSTILE_SITE_KEY` | `deploy.yml`, then `app/src/turnstile.ts` |

The token is the account API token `gameSeater-deploy` (Manage Account, Account API Tokens), with no
IP filter (GitHub's runners have no fixed address), expiring on 2027-12-20. It has two policies:

- **Entire account**: D1 Write (applying migrations) and Pages Write (deploying the front end).
- **Specified Workers** `gameseater-api` and `gameseater-api-preview`: Individual Workers, Editor
  (deploying the two Workers). This is enough for `wrangler deploy`; no account-wide Workers
  permission is needed.

The account also holds other projects. Their Workers are out of reach (Cloudflare answers 403), but
D1 and Pages cannot be narrowed below the account, so those reach the other projects' databases and
Pages projects too: see Accepted risks in `docs/security.md`. The same token is in both environments.
A new Worker (another environment, say) must be added to the second policy before it can be deployed.

To replace the value (before it expires, or if it may have leaked): Roll the token in the dashboard,
then store the new value in both environments without echoing it or leaving a trailing newline:

```sh
read -rs T                              # paste the token, then Enter; nothing is shown
curl -s https://api.cloudflare.com/client/v4/accounts/<account id>/tokens/verify \
  -H "Authorization: Bearer $T"         # "status":"active"
printf '%s' "$T" | gh secret set CLOUDFLARE_API_TOKEN --env preview --repo yetanotheridentifier/gameSeater
printf '%s' "$T" | gh secret set CLOUDFLARE_API_TOKEN --env production --repo yetanotheridentifier/gameSeater
unset T
```

## Checking a deploy

The response headers are the ones in `app/public/_headers` (see `docs/security.md`). Check them on the
deployed site, not the file:

```sh
curl -sI https://gameseater.pages.dev/
curl -sI https://gameseater.pages.dev/n/test   # a deep link: 200, same headers
curl -sI https://gameseater.pages.dev/sw.js
```

The same check runs locally against a build, using Pages' own header and redirect handling:

```sh
npm run build
npx wrangler pages dev app/dist --port 8788   # then curl -sI http://localhost:8788/
```

The Worker deploy checks `/health` itself. The Workers live on the account's workers.dev subdomain,
`dmgctrl` (one per account, shared with the account's other projects): `gameseater-api.dmgctrl.workers.dev`
and `gameseater-api-preview.dmgctrl.workers.dev`. By hand:

```sh
curl -s https://gameseater-api.dmgctrl.workers.dev/health                 # {"ok":true}
curl -sI -H 'Origin: https://gameseater.pages.dev' https://gameseater-api.dmgctrl.workers.dev/health
# Access-Control-Allow-Origin: https://gameseater.pages.dev
```
