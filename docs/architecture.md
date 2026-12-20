# Architecture

How the spec (`requirements.md`) maps onto the code: the packages, the data model, the API and the
flow of a request.

## Packages

| Package | Holds |
| --- | --- |
| `packages/core` | Pure TypeScript shared by the app and the Worker: the identity schemas (`identity.ts`), the optimiser (`optimiser/`). Request bodies and their caps are stated here once |
| `worker` | The API: a Hono app on Cloudflare Workers with one D1 database (`DB`). `src/players.ts` holds the player endpoints; `src/identity.ts` authenticates callers; `src/body.ts` validates bodies with the core schemas |
| `app` | The PWA. `src/api.ts` is the only module that calls the Worker; `src/player.ts` keeps this device's identity in localStorage; screens live under `src/onboarding/` and `src/me/` |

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
(`nameKey` in `packages/core/src/identity.ts`, which suggestions will use too). A matching name is a
warning, never a refusal (FR-ID-3). The welcome screen shows it when it knows the group being joined
(`Welcome`'s `group` prop); the invite flow that supplies the group arrives with groups.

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

## API

Every endpoint has a row in the authorisation matrix (`worker/src/authMatrix.ts`, see
`security.md`). Bodies are JSON, validated with the core schemas; a body that fails gets 400 with
`{ "error": "invalid-body", "fields": [...] }` naming the fields at fault.

| Method and path | Who | Body | Answers |
| --- | --- | --- | --- |
| `GET /health` | Anyone | | 200 `{ "ok": true }` |
| `POST /players` | Anyone | `{ "displayName" }`, identity in the headers | 201 `{ "id", "displayName" }`; 200 with the player as first registered when the same ID and secret register again; 400 for missing or malformed identity headers or body; 409 when the ID is registered with another secret, or was deleted |
| `PATCH /players/:playerId` | The player themself | `{ "displayName" }` to rename, or `{ "delete": true }` | 200 `{ "id", "displayName" }` after a rename; 204 after a delete; 400 for a bad body; 401 without a live player's identity; 404 when `:playerId` is not the caller |

No response carries the secret or its hash. Turnstile is not yet checked on `POST /players`; the place
for it is marked in `worker/src/players.ts`.

## Request flow

The app calls the Worker directly: `fetch` from `app/src/api.ts` to the Worker's workers.dev origin,
with `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`. Which Worker is set at build time:
`VITE_API_URL` when given (pull request previews get the preview Worker from `deploy.yml`), otherwise
the production Worker in a production build and `http://localhost:8787` in development. The Worker
answers only the origins in its `ALLOWED_ORIGINS` with CORS headers (`security.md`), authenticates the
caller where the endpoint needs it, validates the body, and reads and writes D1 with prepared
statements only.
