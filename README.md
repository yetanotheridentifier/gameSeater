# gameSeater
PWA for organising game nights: suggest games, rank preferences, and seat players at tables.

The requirements, architecture and screen designs are in [docs/](docs/).

## Layout

An npm workspaces monorepo:

| Folder | What it is |
| --- | --- |
| `app/` | The PWA: React, TypeScript, Vite, Tailwind and vite-plugin-pwa |
| `worker/` | The API: a Cloudflare Worker using Hono |
| `packages/core/` | Shared logic in pure TypeScript, with no Cloudflare, Hono or React imports |

## Development

Needs Node 24 (see `.nvmrc`).

```sh
npm ci            # install every workspace from the lockfile
npm run dev       # the app at http://localhost:5173
npm run check     # lint, typecheck and every test: the same gate CI runs
```

For the API Worker locally, copy `worker/.dev.vars.example` to `worker/.dev.vars`: it holds only
Cloudflare's Turnstile test secret. `npm run check` needs network access to
`challenges.cloudflare.com`, where the Turnstile tests call Siteverify with the test secrets.

CI (`.github/workflows/ci.yml`) runs `npm ci` and `npm run check` on every pull request and push to `main`.
Deploys to Cloudflare Pages and Workers, D1 migrations, and the secrets they need, are in
[docs/operations.md](docs/operations.md).

| Script | Does |
| --- | --- |
| `npm test` | every workspace's tests, once (`npm run test:watch` to keep watching) |
| `npm run lint` | oxlint over the whole repo |
| `npm run typecheck` | `tsc -b` over every workspace, after checking the Worker's generated types are current |
| `npm run types --workspace worker` | regenerates `worker/worker-configuration.d.ts` after a change to `worker/wrangler.jsonc` |
| `npm run build` | the production app into `app/dist` |
| `npm run preview` | serves `app/dist` at http://localhost:4173, where the app can be installed |
| `npm run icons --workspace app` | regenerates the app icons from `app/public/icon.svg` |
