import { expo } from '@better-auth/expo'
import { getTestInstance } from 'better-auth/test'
import { describe, expect, it, vi } from 'vitest'
import { getCookie, getSetCookie, hasBetterAuthCookies, nitroClient } from '../src/client'
import { nitro } from '../src/index'

const browserMock = vi.hoisted(() => ({
  openAuthSessionAsync: vi.fn(async () => ({
    type: 'success',
    url: 'nitroexample:///dashboard?cookie=better-auth.session_token%3Dsession-value%3B%20Path%3D%2F%3B%20HttpOnly',
  })),
}))

vi.mock('nitro-web-browser', () => browserMock)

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

async function createFixture(expoCompatibility = false) {
  const backing = memoryStorage()
  return {
    backing,
    ...(await getTestInstance(
      {
        emailAndPassword: { enabled: true },
        socialProviders: {
          google: { clientId: 'test', clientSecret: 'test' },
        },
        plugins: [nitro({ expoCompatibility })],
        trustedOrigins: ['nitroexample://'],
      },
      {
        clientOptions: {
          plugins: [
            nitroClient({
              scheme: 'nitroexample',
              storage: backing,
              expoCompatibility,
            }),
          ],
        },
      },
    )),
  }
}


describe('cookie utilities', () => {
  it('merges cookies and removes cookies expired by max-age', () => {
    const initial = getSetCookie('better-auth.session_token=one; Path=/; HttpOnly')
    const merged = getSetCookie(
      'better-auth.session_data=data; Path=/, better-auth.session_token=; Path=/; Max-Age=0',
      initial,
    )
    const parsed = JSON.parse(merged) as Record<string, { value: string }>
    expect(parsed['better-auth.session_token']).toBeUndefined()
    expect(parsed['better-auth.session_data']?.value).toBe('data')
  })

  it('omits expired cookies from outgoing cookie headers', () => {
    const stored = JSON.stringify({
      'better-auth.session_token': { value: 'expired', expires: '2000-01-01T00:00:00.000Z' },
      'better-auth.session_data': { value: 'fresh', expires: null },
    })
    expect(getCookie(stored)).toBe('better-auth.session_data=fresh')
  })

  it.each([
    ['better-auth.session_token=value; Path=/', 'better-auth', true],
    ['__Secure-better-auth.session_token=value; Path=/', 'better-auth', true],
    ['myapp.session_token=value; Path=/', ['better-auth', 'myapp'] as string[], true],
    ['third_party_cookie=value; Path=/', 'better-auth', false],
    ['custom_session_token=value; Path=/', '', true],
  ])('identifies Better Auth cookies for %s', (header, prefix, expected) => {
    expect(hasBetterAuthCookies(header, prefix)).toBe(expected)
  })
})

describe('nitro client plugin', () => {
  it('requires a valid explicit scheme', () => {
    expect(() =>
      nitroClient({
        scheme: '',
        storage: memoryStorage(),
      }),
    ).toThrow('A URL scheme is required')
    expect(() =>
      nitroClient({
        scheme: '   ',
        storage: memoryStorage(),
      }),
    ).toThrow('A URL scheme is required')
    expect(() =>
      nitroClient({
        scheme: 'myapp://',
        storage: memoryStorage(),
      }),
    ).toThrow('Invalid URL scheme')
    expect(() =>
      nitroClient({
        scheme: 'myapp:',
        storage: memoryStorage(),
      }),
    ).toThrow('Invalid URL scheme')
  })

  it('stores cookies and uses them for session requests', async () => {
    const { backing, client, testUser } = await createFixture()
    const result = await client.signIn.email({
      email: testUser.email,
      password: testUser.password,
    })
    expect(result.error).toBeNull()
    expect(backing.values.get('better-auth_cookie')).toContain('better-auth.session_token')
    const session = await client.getSession()
    expect(session.data?.user.email).toBe(testUser.email)
  })

  it('converts relative callback URLs and uses the nitro authorization proxy', async () => {
    const { client } = await createFixture()
    browserMock.openAuthSessionAsync.mockClear()
    const result = await client.signIn.social({
      provider: 'google',
      callbackURL: '/dashboard',
    })
    expect(result.data?.url).toContain('accounts.google')
    expect(browserMock.openAuthSessionAsync).toHaveBeenCalledWith(
      expect.stringContaining('/nitro-authorization-proxy'),
      'nitroexample:///dashboard',
      undefined,
    )
  })



  it('does not merge cookies when the browser auth session is cancelled', async () => {
    const { backing, client } = await createFixture()
    browserMock.openAuthSessionAsync.mockResolvedValueOnce({ type: 'cancel', url: '' })
    await client.signIn.social({
      provider: 'google',
      callbackURL: '/dashboard',
    })
    expect(backing.values.get('better-auth_cookie') ?? '').not.toContain('session-value')
  })

  it('does not merge cookies when a browser redirect has no cookie', async () => {
    const { backing, client } = await createFixture()
    browserMock.openAuthSessionAsync.mockResolvedValueOnce({
      type: 'success',
      url: 'nitroexample:///dashboard',
    })
    await client.signIn.social({
      provider: 'google',
      callbackURL: '/dashboard',
    })
    expect(backing.values.get('better-auth_cookie') ?? '').not.toContain('session-value')
  })

  it('uses the expo authorization proxy in compatibility mode', async () => {
    const { client } = await createFixture(true)
    browserMock.openAuthSessionAsync.mockClear()
    await client.signIn.social({
      provider: 'google',
      callbackURL: '/dashboard',
    })
    expect(browserMock.openAuthSessionAsync).toHaveBeenCalledWith(
      expect.stringContaining('/expo-authorization-proxy'),
      'nitroexample:///dashboard',
      undefined,
    )
  })

  it.each([
    [false, 'nitro-origin'],
    [true, 'expo-origin'],
  ] as const)('adds %s compatibility headers and converts callback URLs', async (expoCompatibility, headerName) => {
    const plugin = nitroClient({
      scheme: 'nitroexample',
      storage: memoryStorage(),
      expoCompatibility,
    })
    const init = plugin.fetchPlugins[0]?.init
    expect(init).toBeTypeOf('function')
    const result = await init?.('https://api.example/api/auth/sign-in/social', {
      baseURL: 'https://api.example/api/auth',
      body: { callbackURL: '/dashboard' },
    })
    expect(result?.options.headers).toMatchObject({
      [headerName]: 'nitroexample://',
      'x-skip-oauth-proxy': 'true',
    })
    expect(result?.options.body?.callbackURL).toBe('nitroexample:///dashboard')
  })

  it('clears stored cookies and cached session data on sign-out', async () => {
    const { backing, client, testUser } = await createFixture()
    await client.signIn.email({ email: testUser.email, password: testUser.password })
    await client.getSession()
    expect(backing.values.get('better-auth_cookie')).toBeTruthy()
    await client.signOut()
    expect(backing.values.get('better-auth_cookie')).toBe('{}')
    expect(backing.values.get('better-auth_session_data')).toBe('{}')
  })

  it('does not send cookies or native origin for ID token sign-in', async () => {
    const backing = memoryStorage()
    backing.values.set(
      'better-auth_cookie',
      JSON.stringify({
        'better-auth.session_token': { value: 'stored-token', expires: null },
      }),
    )
    const plugin = nitroClient({ scheme: 'nitroexample', storage: backing })
    const result = await plugin.fetchPlugins[0]?.init?.(
      'https://api.example/api/auth/sign-in/social',
      {
        baseURL: 'https://api.example/api/auth',
        body: { idToken: { token: 'id-token' } },
      },
    )
    expect(result?.options.headers).toMatchObject({
      'x-skip-oauth-proxy': 'true',
    })
    expect(result?.options.headers).not.toHaveProperty('cookie')
    expect(result?.options.headers).not.toHaveProperty('nitro-origin')
  })

  it('sends cookies and native origin for link-social ID token requests', async () => {
    const backing = memoryStorage()
    backing.values.set(
      'better-auth_cookie',
      JSON.stringify({
        'better-auth.session_token': { value: 'stored-token', expires: null },
      }),
    )
    const plugin = nitroClient({ scheme: 'nitroexample', storage: backing })
    const result = await plugin.fetchPlugins[0]?.init?.(
      'https://api.example/api/auth/link-social',
      {
        baseURL: 'https://api.example/api/auth',
        body: { idToken: { token: 'id-token' } },
      },
    )
    expect(result?.options.headers).toMatchObject({
      cookie: 'better-auth.session_token=stored-token',
      'nitro-origin': 'nitroexample://',
      'x-skip-oauth-proxy': 'true',
    })
  })

  it('interoperates with the upstream Expo server plugin in compatibility mode', async () => {
    const backing = memoryStorage()
    const { client, testUser } = await getTestInstance(
      {
        emailAndPassword: { enabled: true },
        plugins: [expo()],
        trustedOrigins: ['nitroexample://'],
      },
      {
        clientOptions: {
          plugins: [
            nitroClient({
              scheme: 'nitroexample',
              storage: backing,
              expoCompatibility: true,
            }),
          ],
        },
      },
    )

    const result = await client.signIn.email({
      email: testUser.email,
      password: testUser.password,
    })
    expect(result.error).toBeNull()
    const session = await client.getSession()
    expect(session.data?.user.email).toBe(testUser.email)
  })

  it('normalizes mixed-case schemes for OAuth callbacks and headers', async () => {
    const backing = memoryStorage()
    const { client } = await getTestInstance(
      {
        emailAndPassword: { enabled: true },
        socialProviders: {
          google: { clientId: 'test', clientSecret: 'test' },
        },
        plugins: [nitro()],
        trustedOrigins: ['myapp://'],
      },
      {
        clientOptions: {
          plugins: [
            nitroClient({
              scheme: '  MyApp  ',
              storage: backing,
            }),
          ],
        },
      },
    )

    browserMock.openAuthSessionAsync.mockClear()
    browserMock.openAuthSessionAsync.mockResolvedValueOnce({
      type: 'success',
      url: 'MyApp:///dashboard?cookie=better-auth.session_token%3Dmixed-case-token%3B%20Path%3D%2F%3B%20HttpOnly',
    })

    await client.signIn.social({
      provider: 'google',
      callbackURL: '/dashboard',
    })

    expect(browserMock.openAuthSessionAsync).toHaveBeenCalledWith(
      expect.stringContaining('/nitro-authorization-proxy'),
      'myapp:///dashboard',
      undefined,
    )
    expect(backing.values.get('better-auth_cookie')).toContain('mixed-case-token')
  })

  it('ignores malformed URLs, non-Better-Auth cookies, and unchanged session tokens on OAuth redirect', async () => {
    const { backing, client } = await createFixture()
    // Seed an empty cookie jar so initial oauth_state writes do not trigger
    // the null -> object transition in hasSessionCookieChanged.
    backing.values.set('better-auth_cookie', '{}')
    const onSessionSignal = vi.fn()
    client.$store.listen('$sessionSignal', onSessionSignal)
    onSessionSignal.mockClear()

    browserMock.openAuthSessionAsync.mockResolvedValueOnce({
      type: 'success',
      url: '::not-a-url',
    })
    await expect(
      client.signIn.social({
        provider: 'google',
        callbackURL: '/dashboard',
      }),
    ).resolves.toBeDefined()
    expect(backing.values.get('better-auth_cookie') ?? '').not.toContain('session_token')
    expect(onSessionSignal).not.toHaveBeenCalled()

    browserMock.openAuthSessionAsync.mockResolvedValueOnce({
      type: 'success',
      url: 'nitroexample:///dashboard?cookie=other%3D1',
    })
    await client.signIn.social({
      provider: 'google',
      callbackURL: '/dashboard',
    })
    const afterOtherCookie = backing.values.get('better-auth_cookie') ?? ''
    expect(afterOtherCookie).not.toContain('other')
    expect(afterOtherCookie).not.toContain('session_token')
    expect(onSessionSignal).not.toHaveBeenCalled()

    const tokenUrl =
      'nitroexample:///dashboard?cookie=better-auth.session_token%3Dsame-token%3B%20Path%3D%2F%3B%20HttpOnly'
    browserMock.openAuthSessionAsync.mockResolvedValueOnce({
      type: 'success',
      url: tokenUrl,
    })
    await client.signIn.social({
      provider: 'google',
      callbackURL: '/dashboard',
    })
    expect(onSessionSignal).toHaveBeenCalledTimes(1)

    // Returning the same session token must not fire a redundant $sessionSignal.
    browserMock.openAuthSessionAsync.mockResolvedValueOnce({
      type: 'success',
      url: tokenUrl,
    })
    await client.signIn.social({
      provider: 'google',
      callbackURL: '/dashboard',
    })
    expect(onSessionSignal).toHaveBeenCalledTimes(1)
  })
})
