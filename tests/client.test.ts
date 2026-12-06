import { getTestInstance } from 'better-auth/test'
import { describe, expect, it, vi } from 'vitest'
import { nitroClient } from '../src/client'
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

describe('nitro client plugin', () => {
  it('requires an explicit scheme', () => {
    expect(() =>
      nitroClient({
        scheme: '',
        storage: memoryStorage(),
      }),
    ).toThrow('A URL scheme is required')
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
})
