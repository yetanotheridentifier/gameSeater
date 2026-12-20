import { Hono } from 'hono'
import { routePath } from 'hono/route'
import { apiCors } from './cors.ts'
import { players } from './players.ts'

const app = new Hono<{ Bindings: Env }>()

app.use('*', apiCors)

app.get('/health', c => c.json({ ok: true }))

app.route('/', players)

// Logs the route and the error's name only: never the request's headers, body or URL query, and not
// the error's message, which could quote them. The caller gets no detail either.
app.onError((error, c) => {
  console.error('request failed', c.req.method, routePath(c, -1), error.name)
  return c.json({ error: 'internal' }, 500)
})

export default app
