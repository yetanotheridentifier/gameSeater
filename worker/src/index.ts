import { Hono } from 'hono'
import { apiCors } from './cors.ts'

const app = new Hono<{ Bindings: Env }>()

app.use('*', apiCors)

app.get('/health', c => c.json({ ok: true }))

export default app
