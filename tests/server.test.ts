import { magicLinkClient } from 'better-auth/client/plugins'
import { magicLink } from 'better-auth/plugins'
import { getTestInstance } from 'better-auth/test'
import { describe, expect, it } from 'vitest'
import { nitroClient } from '../src/client'
import { nitro } from '../src/index'


function memoryStorage() {
  const values = new Map<string, string>()
  return {
    values,
    async getItem(key: string) {
      return values.get(key) ?? null
    },
    async setItem(key: string, value: string) {
      if (value === '') values.delete(key)
      else values.set(key, value)
    },
    async removeItem(key: string) {
      values.delete(key)
    },
  }
}

const googleProvider = {
  google: { clientId: 'test', clientSecret: 'test' },
}

async function createAuth(expoCompatibility = false) {
  return getTestInstance({
    baseURL: 'https://app.example',
    socialProviders: googleProvider,
    plugins: [nitro({ expoCompatibility })],
  })
}

function proxyRequest(path: string, authorizationURL: string) {
  return new Request(
    `https://app.example/api/auth${path}?authorizationURL=${encodeURIComponent(authorizationURL)}`,
  )
}

async function issueSignInURL(auth: {
  handler: (request: Request) => Promise<Response>
}) {
  const response = await auth.handler(
    new Request('https://app.example/api/auth/sign-in/social', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'google', callbackURL: 'nitroexample://auth' }),
    }),
  )
  const data = (await response.json()) as { url?: string }
  if (!data.url) throw new Error('sign-in did not return an authorization URL')
  return data.url
}

describe('nitro server plugin', () => {
  it('registers the nitro authorization proxy by default', async () => {
    const { auth } = await createAuth()
    const target = await issueSignInURL(auth)
    const response = await auth.handler(
      proxyRequest('/nitro-authorization-proxy', target),
    )
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(target)
  })

  it('registers the expo-compatible authorization proxy when enabled', async () => {
    const { auth } = await createAuth(true)
    const target = await issueSignInURL(auth)
    const response = await auth.handler(
      proxyRequest('/expo-authorization-proxy', target),
    )
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(target)
  })

  it('rejects a state the server did not issue', async () => {
    const { auth } = await createAuth()
    const target = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=forged'
    const response = await auth.handler(
      proxyRequest('/nitro-authorization-proxy', target),
    )
    expect(response.status).toBe(400)
    expect(response.headers.get('location')).toBeNull()
  })

  it.each([
    ['malformed', 'not-a-url'],
    ['non-https', 'http://accounts.google.com/o/oauth2/v2/auth?state=x'],
    ['fragment', 'https://accounts.google.com/o/oauth2/v2/auth?state=x#fragment'],
    ['same-origin', 'https://app.example/api/auth/callback/google?state=x'],
    ['unconfigured', 'https://unconfigured.example/authorize?state=x'],
  ])('rejects a %s authorization URL', async (_name, authorizationURL) => {
    const { auth } = await createAuth()
    const response = await auth.handler(
      proxyRequest('/nitro-authorization-proxy', authorizationURL),
    )
    expect(response.status).toBe(400)
    expect(response.headers.get('location')).toBeNull()
  })

  it('promotes nitro-origin into origin when no origin is present', async () => {
    const plugin = nitro()
    const request = new Request('https://app.example/api/auth/sign-in/email', {
      headers: { 'nitro-origin': 'nitroexample://' },
    })
    const result = await plugin.onRequest?.(request)
    const updated = result && 'request' in result ? result.request : request
    expect(updated.headers.get('origin')).toBe('nitroexample://')
  })

  it('does not override an existing origin', async () => {
    const plugin = nitro()
    const request = new Request('https://app.example/api/auth/sign-in/email', {
      headers: {
        origin: 'https://web.example',
        'nitro-origin': 'nitroexample://',
      },
    })
    const result = await plugin.onRequest?.(request)
    expect(result).toBeUndefined()
    expect(request.headers.get('origin')).toBe('https://web.example')
  })

  it('uses expo-origin in compatibility mode', async () => {
    const plugin = nitro({ expoCompatibility: true })
    const request = new Request('https://app.example/api/auth/sign-in/email', {
      headers: { 'expo-origin': 'nitroexample://' },
    })
    const result = await plugin.onRequest?.(request)
    const updated = result && 'request' in result ? result.request : request
    expect(updated.headers.get('origin')).toBe('nitroexample://')
  })
})


describe('nitro deep-link cookie injection', () => {
  it('injects the session cookie into a trusted magic-link redirect', async () => {
    let magicLinkToken = ''
    const backing = memoryStorage()
    const { client } = await getTestInstance(
      {
        plugins: [
          nitro(),
          magicLink({
            async sendMagicLink({ token }) {
              magicLinkToken = token
            },
          }),
        ],
        trustedOrigins: ['nitroexample://'],
      },
      {
        clientOptions: {
          plugins: [
            nitroClient({ scheme: 'nitroexample', storage: backing }),
            magicLinkClient(),
          ],
        },
      },
    )

    await client.signIn.magicLink({
      email: 'test@example.com',
      callbackURL: '/dashboard',
    })
    expect(magicLinkToken).toBeTruthy()

    let redirectHandled = false
    const { error } = await client.magicLink.verify({
      query: {
        token: magicLinkToken,
        callbackURL: 'nitroexample:///dashboard',
      },
      fetchOptions: {
        onError(context) {
          redirectHandled = true
          expect(context.response.status).toBe(302)
          const location = context.response.headers.get('location')
          expect(location).toBeTruthy()
          const url = new URL(location ?? '')
          expect(url.protocol).toBe('nitroexample:')
          expect(url.searchParams.get('cookie')).toContain('better-auth.session_token')
        },
      },
    })
    expect(redirectHandled).toBe(true)
    expect(error?.status).toBe(302)
  })

  it('does not inject cookies into untrusted deep links', async () => {
    let magicLinkToken = ''
    const backing = memoryStorage()
    const { client } = await getTestInstance(
      {
        plugins: [
          nitro(),
          magicLink({
            async sendMagicLink({ token }) {
              magicLinkToken = token
            },
          }),
        ],
        trustedOrigins: [],
      },
      {
        clientOptions: {
          plugins: [
            nitroClient({ scheme: 'nitroexample', storage: backing }),
            magicLinkClient(),
          ],
        },
      },
    )

    await client.signIn.magicLink({
      email: 'untrusted@example.com',
      callbackURL: '/dashboard',
    })
    expect(magicLinkToken).toBeTruthy()

    let redirectHandled = false
    await client.magicLink.verify({
      query: {
        token: magicLinkToken,
        callbackURL: 'nitroexample:///dashboard',
      },
      fetchOptions: {
        onError(context) {
          redirectHandled = true
          const location = context.response.headers.get('location')
          if (!location?.startsWith('nitroexample:')) {
            throw new Error(`unexpected redirect location: ${location}`)
          }
          expect(new URL(location).searchParams.get('cookie')).toBeNull()
        },
      },
    })
    expect(redirectHandled).toBe(true)
  })
})
