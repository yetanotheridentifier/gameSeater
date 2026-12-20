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
| `script-src` | `'self'` | No inline script, `eval` or third-party script. The service worker is registered from the external `registerSW.js`, and the build emits no inline script |
| `style-src` | `'self'` | The build emits one stylesheet and no inline `<style>` or `style=""`. React's `style` prop sets styles through the DOM, which the CSP allows |
| `img-src`, `font-src`, `manifest-src`, `worker-src` | `'self'` | Icons, the web manifest, the service worker (and later the optimiser's Web Worker) |
| `connect-src` | `'self'` | The service worker's precache. The API Worker's origin is added here when it exists |
| `frame-ancestors` | `'none'` | The app cannot be framed (clickjacking) |
| `object-src`, `base-uri`, `form-action` | `'none'` | No plugins, no `<base>` rewriting, no form posts: forms are handled in script |

Known additions to come, each a deliberate widening with its own review: the API Worker's origin in
`connect-src`; `'wasm-unsafe-eval'` in `script-src` for the HiGHS WebAssembly solver; and Turnstile's
`https://challenges.cloudflare.com` in `script-src` and `frame-src`, the one third-party script the
spec allows.

Pages also adds `Access-Control-Allow-Origin: *` to static assets. It is left in place: everything
served is public, no response carries credentials, and `Cross-Origin-Resource-Policy` still stops
other sites embedding the files.

`app/public/_redirects` proxies the deep links `/join` and `/n/*` to the app shell with a 200, so the
URL stays as typed and the client routes it. Pages also falls back to `index.html` for any other
unknown path, because the build has no top-level `404.html`.

## Supply chain and secrets

- **Dependabot** (`.github/dependabot.yml`) checks npm (the root lockfile covers every workspace) and
  GitHub Actions every Monday. A release must be 7 days old before it is proposed, matching the
  `min-release-age=7` cooldown used for local installs. Minor and patch updates arrive as one grouped PR
  per ecosystem; each major update is its own PR.
- **Dependabot security updates** are on, so a known-vulnerable dependency gets a PR outside the weekly
  schedule.
- **Secret scanning and push protection** are on for the repository (a repository setting, not a file).
  A push containing a recognised secret is rejected.
- GitHub Actions are pinned to commit SHAs and every workflow declares least-privilege `permissions:`.
