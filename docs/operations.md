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
  On a pull request, a second job with `pull-requests: write` posts the preview URL on the PR and
  updates that comment on later pushes.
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

## Migrations

D1 migrations are the numbered SQL files in `worker/migrations/` (`0001_baseline.sql`, and so on),
applied in order and recorded in each database's `d1_migrations` table. `0001_baseline.sql` creates no
tables; the data model's tables arrive in later migrations.

- Add one with `npx wrangler d1 migrations create DB <name>` in `worker/`, and never edit one that has
  been applied anywhere.
- The Worker tests apply every migration to a fresh local database for each environment, so a
  migration that fails to apply fails `npm run check`.
- Apply them locally with `npx wrangler d1 migrations apply DB --local` in `worker/`.
- The deploy applies them to the environment's remote database before deploying the Worker, so a
  deployed Worker never runs ahead of its schema. Keep each migration additive, so the Worker still
  running during the deploy keeps working; remove a column or table only in a later migration, once
  no deployed code uses it.
- PR deploys apply a branch's migrations to the shared preview database before the PR merges. If a
  branch's migration is abandoned, the preview database keeps it: recreate that database (it holds
  only test data) rather than writing a migration to undo it.

## Setting up Cloudflare

Done once, by the account owner, in the Cloudflare account that holds gameSeater:

1. Create the databases: in `worker/`, `npx wrangler d1 create gameseater-preview` and
   `npx wrangler d1 create gameseater-production`. Each prints a `database_id`: put them in
   `worker/wrangler.jsonc` in place of `REPLACE_WITH_PREVIEW_DATABASE_ID` and
   `REPLACE_WITH_PRODUCTION_DATABASE_ID`, by pull request. Database IDs are not secret.
2. Create the Pages project `gameseater` (direct upload, production branch `main`).
3. Create the API token and set the secret and variable below.
4. Merge, or re-run the latest deploy on `main`, and approve the `production` deployment.

## Secrets and variables

Names only; the values live in GitHub (Settings, Secrets and variables, Actions, and Settings,
Environments).

| Name | Kind | Holds | Used by |
| --- | --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | secret in the `preview` and `production` environments | A Cloudflare API token, permissions below | `deploy.yml` |
| `CLOUDFLARE_ACCOUNT_ID` | repository variable | The Cloudflare account ID (not secret); setting it switches the deploy jobs on | `deploy.yml` |

The token is an account-owned API token for the gameSeater account only, with no IP filter (GitHub's
runners have no fixed address):

- Workers Scripts: Edit (deploying the two Workers)
- D1: Edit (applying migrations)
- Cloudflare Pages: Edit (deploying the front end)

The same token or two different ones can go in the two environments.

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

The Worker deploy checks `/health` itself. By hand, with the URL from the deploy log:

```sh
curl -s https://gameseater-api.<subdomain>.workers.dev/health                 # {"ok":true}
curl -sI -H 'Origin: https://gameseater.pages.dev' https://gameseater-api.<subdomain>.workers.dev/health
# Access-Control-Allow-Origin: https://gameseater.pages.dev
```
