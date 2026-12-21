import { Hono } from 'hono'
import { apiCors } from './cors.ts'
import { handleError } from './errors.ts'
import { bodyCap, limitWritesByIp } from './limits.ts'
import { groups } from './groups.ts'
import { players } from './players.ts'

const app = new Hono<{ Bindings: Env }>()

// CORS first, so every refusal below still reaches the page. Then the per-IP write limit and the body
// cap, before any route reads the body or the database.
app.use('*', apiCors)
app.use('*', limitWritesByIp)
app.use('*', bodyCap)

app.get('/health', c => c.json({ ok: true }))

app.route('/', players)
app.route('/', groups)

app.onError(handleError)

export default app
