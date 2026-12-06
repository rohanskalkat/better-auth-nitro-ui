import { Hono } from 'hono'
import { auth } from './auth'
import { migrateDatabase } from './db'

await migrateDatabase()

const app = new Hono()

app.get('/health', (c) => c.json({ ok: true }))
app.all('/api/auth/*', (c) => auth.handler(c.req.raw))

const port = Number(process.env.PORT ?? 8787)
console.log(`Better Auth example server listening on http://127.0.0.1:${port}`)

export default {
  port,
  hostname: process.env.HOST ?? '127.0.0.1',
  fetch: app.fetch,
}
