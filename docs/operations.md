# Operations

Environments, deploys, secrets and how to check them.

## Environments

| Environment | URL | Deployed from |
| --- | --- | --- |
| Production | https://gameseater.pages.dev | every push to `main` |
| PR preview | `https://<hash>.gameseater.pages.dev`, plus a branch alias | every pull request from a branch of this repository |
| Local | http://localhost:5173 (`npm run dev`), http://localhost:4173 (`npm run preview`) | the working tree |

The front end is the Cloudflare Pages project `gameseater`, a direct-upload project (Pages does not
build it; GitHub Actions does) with `main` as its production branch.

## Deploys

`.github/workflows/deploy.yml` runs on every pull request and every push to `main`. It builds the app
with `npm run build` and uploads `app/dist` with `wrangler pages deploy`, run through `npx` at an exact
Wrangler version. On a pull request, a second job with `pull-requests: write` posts the preview URL on
the PR and updates that comment on later pushes.

The deploy is separate from CI and is not a required check: `check` in `ci.yml` is the merge gate, and
`main` only takes commits that passed it. When the Cloudflare secrets are not available to a run (they
are not set, the PR comes from a fork, or Dependabot opened it), the deploy job skips with a
"Deploy skipped" notice and succeeds.

## Secrets

Repository secrets (Settings, Secrets and variables, Actions). Names only; the values live in GitHub.

| Secret | Holds | Used by |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | A Cloudflare API token with only Account, Cloudflare Pages, Edit | `deploy.yml` |
| `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account ID that owns the `gameseater` Pages project | `deploy.yml` |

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
