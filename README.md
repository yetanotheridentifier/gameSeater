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

## Setup from a new clone

You need Git and Node 24 (`.nvmrc`). Nothing else: no Cloudflare account or login is used locally.

1. **Node.** With [nvm](https://github.com/nvm-sh/nvm): `nvm install` (reads `.nvmrc`), then `nvm use`.
2. **Install.** `npm ci` from the repo root installs every workspace from the lockfile. If your npm
   config sets `ignore-scripts=true`, nothing here needs install scripts, but run Wrangler as
   `npx --no-install wrangler ...` so it comes from the lockfile rather than being fetched.
3. **Local secrets.** `cp worker/.dev.vars.example worker/.dev.vars`. It holds only Cloudflare's
   published Turnstile test secret, so it is safe and needs no editing.
4. **Run it.** `npm run dev` applies the local D1 migrations, then starts the app at
   http://localhost:5173 and the API Worker (`wrangler dev`, local environment, local D1) at
   http://localhost:8787. `curl http://localhost:8787/health` answers `{"ok":true}`. Ctrl+C stops both.
5. **Seed data.** `npm run seed` loads `worker/seeds/*.sql` into the local database (migrations first).
   It only ever touches the local database and is safe to run again. It loads twelve dev players
   with test secrets (see [docs/operations.md](docs/operations.md)).
6. **Check.** `npm run check` runs lint, typecheck and every test: the gate CI runs. Four Turnstile tests
   call the real Siteverify at `challenges.cloudflare.com` with Cloudflare's test secrets. They are
   optional: when Cloudflare cannot be reached or answers with a server error they are skipped, and
   the run prints `Live Siteverify tests SKIPPED: <reason>` (in CI, also a warning on the run).
   `TURNSTILE_LIVE=skip npm run check` skips them on purpose, for working offline.

The local database is a SQLite file under `worker/.wrangler/` (gitignored). To start over, stop
`npm run dev` and delete that folder.

### WSL2

- Keep the clone in the Linux filesystem (`~/projects/gameSeater`), not under `/mnt/c`. Installs, file
  watching and Wrangler's SQLite files are much slower and less reliable on the Windows drive.
- File watching (Vite hot reload, `wrangler dev` reloads) works for files edited inside WSL. Editing
  from a Windows editor is fine through the `\\wsl$\` path or VS Code's WSL extension; edits made
  through `/mnt/c` copies of the repo are not seen reliably.
- `localhost` forwarding is on by default: open http://localhost:5173 in a Windows browser. If it does
  not load, check that `localhostForwarding` is not disabled in `%UserProfile%\.wslconfig`, or use the
  WSL address from `hostname -I`.
- If the Windows browser shows an empty response (`ERR_EMPTY_RESPONSE`) or cannot connect while the
  same URL works inside WSL, a Windows port proxy rule may hold the port, which stops WSL forwarding
  it. In PowerShell, `netsh interface portproxy show all` lists the rules. Remove one on 5173 or 8787
  from an administrator PowerShell (`netsh interface portproxy delete v4tov4 listenport=5173
  listenaddress=0.0.0.0`), then restart `npm run dev` so WSL forwards the port again.
- Run `npm run dev` in one WSL terminal and everything else (tests, git) in another.

## Development

Setup from a clone is below. Day to day:

```sh
npm run dev       # migrations, then the app (:5173) and the Worker with local D1 (:8787)
npm run seed      # load worker/seeds into the local database
npm run check     # lint, typecheck and every test: the same gate CI runs
npm run e2e       # Playwright on a mobile viewport, against the built app (not part of check)
```

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm run check` and `npm run e2e` on every pull request and push to `main`.
Deploys to Cloudflare Pages and Workers, D1 migrations, and the secrets they need, are in
[docs/operations.md](docs/operations.md).

| Script | Does |
| --- | --- |
| `npm run dev:app` | the app alone, without the Worker or migrations |
| `npm test` | every workspace's tests, once (`npm run test:watch` to keep watching) |
| `npm run e2e` | the end-to-end tests; first `npx playwright install chromium`, plus `sudo npx playwright install-deps chromium` for system libraries on WSL2 (see [docs/operations.md](docs/operations.md)) |
| `npm run lint` | oxlint over the whole repo |
| `npm run typecheck` | `tsc -b` over every workspace, after checking the Worker's generated types are current |
| `npm run types --workspace worker` | regenerates `worker/worker-configuration.d.ts` after a change to `worker/wrangler.jsonc` |
| `npm run build` | the production app into `app/dist` |
| `npm run preview` | serves `app/dist` at http://localhost:4173, where the app can be installed |
| `npm run icons --workspace app` | regenerates the app icons from `app/public/icon.svg` |
