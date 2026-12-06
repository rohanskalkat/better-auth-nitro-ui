import { getTestInstance } from 'better-auth/test'
import { describe, expect, it } from 'vitest'
import { nitro } from '../src/index'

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

describe('nitro server plugin', () => {
  it('registers the nitro authorization proxy by default', async () => {
    const { auth } = await createAuth()
    const target = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=abc'
    const response = await auth.handler(
      proxyRequest('/nitro-authorization-proxy', target),
    )
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(target)
  })

  it('registers the expo-compatible authorization proxy when enabled', async () => {
    const { auth } = await createAuth(true)
    const target = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=abc'
    const response = await auth.handler(
      proxyRequest('/expo-authorization-proxy', target),
    )
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(target)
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
