import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { nitro } from 'better-auth-nitro-ui'
import { db } from './db'
import * as schema from './schema'

const googleClientId = process.env.GOOGLE_CLIENT_ID
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET

const secret = process.env.BETTER_AUTH_SECRET
if (process.env.NODE_ENV === 'production' && !secret) {
  throw new Error('BETTER_AUTH_SECRET must be set in production')
}

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL ?? 'http://127.0.0.1:8787/api/auth',
  secret: secret || 'better-auth-nitro-ui-development-secret',
  database: drizzleAdapter(db, {
    provider: 'sqlite',
    schema,
  }),
  emailAndPassword: {
    enabled: true,
  },
  socialProviders: {
    ...(googleClientId && googleClientSecret
      ? {
          google: {
            clientId: googleClientId,
            clientSecret: googleClientSecret,
          },
        }
      : {}),
  },
  plugins: [nitro()],
  trustedOrigins: ['authexample://'],
})
