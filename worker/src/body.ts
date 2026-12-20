import type { Context } from 'hono'

/** The part of a Zod schema this needs, so the Worker takes schemas from `@gameseater/core` only. */
type Schema<T> = {
  safeParse(value: unknown):
    | { success: true; data: T }
    | { success: false; error: { issues: readonly { path: readonly PropertyKey[] }[] } }
}

export type Parsed<T> = { ok: true; data: T } | { ok: false; response: Response }

/**
 * Reads the request body as JSON and validates it with a shared schema from `@gameseater/core`. A
 * body that is not JSON, or does not match, gets 400 naming the fields at fault, with no echo of
 * what was sent.
 */
export async function parseBody<T>(c: Context, schema: Schema<T>): Promise<Parsed<T>> {
  let raw: unknown
  try {
    raw = await c.req.json()
  } catch {
    return { ok: false, response: c.json({ error: 'invalid-body', fields: [] }, 400) }
  }
  const result = schema.safeParse(raw)
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map(issue => issue.path.map(String).join('.')))]
    return { ok: false, response: c.json({ error: 'invalid-body', fields }, 400) }
  }
  return { ok: true, data: result.data }
}
