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
| `script-src` | `'self' 'wasm-unsafe-eval'` | No inline script, `eval` or third-party script. The service worker is registered from the external `registerSW.js`, and the build emits no inline script. `'wasm-unsafe-eval'`: see below |
| `style-src` | `'self'` | The build emits one stylesheet and no inline `<style>` or `style=""`. React's `style` prop sets styles through the DOM, which the CSP allows |
| `img-src`, `font-src`, `manifest-src`, `worker-src` | `'self'` | Icons, the web manifest, the service worker (and later the optimiser's Web Worker) |
| `connect-src` | `'self'` | The service worker's precache. The API Worker's origin is added here when it exists |
| `frame-ancestors` | `'none'` | The app cannot be framed (clickjacking) |
| `object-src`, `base-uri`, `form-action` | `'none'` | No plugins, no `<base>` rewriting, no form posts: forms are handled in script |

**`'wasm-unsafe-eval'`** lets the page and its Web Workers compile WebAssembly, and nothing else:
`eval`, `new Function` and string timers stay blocked (that would be `'unsafe-eval'`, which the CSP
does not have and `app/src/hosting.test.ts` refuses). The optimiser needs it: HiGHS is WebAssembly,
and the spec runs the optimiser on the client only, in a Web Worker, so the server never solves
anything. The module it compiles is `highs.wasm`, emitted by the build as a same-origin asset and
fetched under `connect-src 'self'`, so the directive admits no code from anywhere else. Without it,
Chromium refuses with "Compiling or instantiating WebAssembly module violates the following Content
Security policy directive"; `e2e/devPage.spec.ts` solves in the Web Worker under the production
headers and fails on any CSP violation. The shared Zod schemas run in Zod's `jitless` mode, so Zod
never probes for `new Function` (the probe alone is reported as a violation).

The optimiser dev page (`/dev`, docs/operations.md) is built into pull request previews only, never
production, and validates what is pasted into it with the core input schema (length, count and
character caps) before solving. It renders text through React only.

Known additions to come, each a deliberate widening with its own review: the API Worker's origin in
`connect-src`; and Turnstile's `https://challenges.cloudflare.com` in `script-src` and `frame-src`, the
one third-party script the spec allows.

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

Preflights allow the methods `GET`, `POST`, `PUT`, `PATCH` and the request headers `Content-Type`,
`X-Player-Id` and `X-Player-Secret`, cached for 10 minutes; requested headers outside that list are
never echoed back. `Access-Control-Allow-Credentials` is never sent: players authenticate with
headers, not cookies. Responses carry `Vary: Origin`. `worker/src/cors.test.ts` and
`worker/src/index.test.ts` pin this for each environment's configuration.

CORS only governs what a browser page may read. It is not access control: scripts outside a browser
can call the API from anywhere, which is why every endpoint authorises the caller itself.

The app's CSP has `connect-src 'self'` until the front end calls the API, at which point the
production Worker's workers.dev origin is added to `connect-src` in `app/public/_headers`.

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
  rows themselves: no route has two rows, a `public` row expects the same status from every caller,
  and a `members` row gives a non-member 404, never 403. Tests on small fixture apps pin each of
  these checks.

Both run in `npm run check`, so CI's `check` job fails on a missing row.

No players, groups or roles exist yet, so every identified caller presents a well-formed player ID
and secret the server never issued. That is enough for public rows, where identity must make no
difference; each identified caller's setup becomes a real fixture as those endpoints arrive.

| Endpoint | Access | Anonymous | Non-member | Member | Organiser | Admin | Removed member |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /health` | public | 200 | 200 | 200 | 200 | 200 | 200 |

## Turnstile

`verifyTurnstile` in `worker/src/turnstile.ts` checks a Turnstile token with Cloudflare's Siteverify,
using the Worker secret `TURNSTILE_SECRET_KEY` and, when known, the visitor's IP. The spec puts the
check on player and group creation; no endpoint calls it yet. It fails closed, and
`worker/src/turnstile.test.ts` pins each case:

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

A pass does not check the hostname or action: each endpoint that uses the helper compares them with
what its environment expects, so a token from a widget on another site is refused. Tokens are
single-use, and Siteverify refuses a replayed one (`timeout-or-duplicate`).

The tests also run against the real Siteverify with Cloudflare's test secrets (always passes, always
fails, token already spent) and an unknown secret. Test secrets accept only the dummy token from test
site keys and real secrets refuse it, so the test keys used locally and in CI cannot get past a
deployed Worker. The app's build falls back to the test site key only outside a production build.

The widget script is not on any page yet. When it is, the CSP gains
`https://challenges.cloudflare.com` in `script-src` and `frame-src` (see above).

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
