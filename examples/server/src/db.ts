import { fileURLToPath } from 'node:url'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import * as schema from './schema'

const defaultDatabaseFile = fileURLToPath(new URL('../auth.db', import.meta.url))
const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url))

const client = createClient({
  url: process.env.DATABASE_URL ?? `file:${defaultDatabaseFile}`,
  authToken: process.env.DATABASE_AUTH_TOKEN,
})

export const db = drizzle({ client, schema })

export function migrateDatabase() {
  return migrate(db, { migrationsFolder })
}
