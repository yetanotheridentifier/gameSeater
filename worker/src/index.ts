import { Hono } from 'hono'
import { apiCors } from './cors.ts'
import { datePolls } from './datePolls.ts'
import { handleError } from './errors.ts'
import { bodyCap, limitWritesByIp } from './limits.ts'
import { groups } from './groups.ts'
import { nights, purgeNights } from './nights.ts'
import { plans } from './plans.ts'
import { players } from './players.ts'
import { responses } from './responses.ts'
import { suggestions } from './suggestions.ts'

export const app = new Hono<{ Bindings: Env }>()

// CORS first, so every refusal below still reaches the page. Then the per-IP write limit and the body
// cap, before any route reads the body or the database.
app.use('*', apiCors)
app.use('*', limitWritesByIp)
app.use('*', bodyCap)

app.get('/health', c => c.json({ ok: true }))

app.route('/', players)
app.route('/', groups)
app.route('/', nights)
app.route('/', datePolls)
app.route('/', suggestions)
app.route('/', responses)
app.route('/', plans)

app.onError(handleError)

export default {
  fetch: app.fetch,
  /**
   * The daily Cron Trigger (wrangler.jsonc). The clock is the time the run was scheduled for, so a
   * late run deletes exactly what one on time would have.
   */
  scheduled: (controller, env) => purgeNights(env.DB, new Date(controller.scheduledTime)),
} satisfies ExportedHandler<Env>
