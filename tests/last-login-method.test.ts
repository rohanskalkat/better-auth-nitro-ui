import { getTestInstance } from 'better-auth/test'
import { describe, expect, it, vi } from 'vitest'
import { nitroClient } from '../src/client'
import { nitro } from '../src/index'
import { lastLoginMethodClient } from '../src/plugins/index'
import type { NitroAuthStorage } from '../src/storage'

const browserMock = vi.hoisted(() => ({
  openAuthSessionAsync: vi.fn(async () => ({
    type: 'success',
    url: 'nitroexample:///dashboard?cookie=better-auth.session_token%3Dbrowser-session%3B%20Path%3D%2F%3B%20HttpOnly',
  })),
}))

vi.mock('nitro-web-browser', () => browserMock)

function asyncMemoryStorage() {
  const values = new Map<string, string>()
  const storage: NitroAuthStorage = {
    async getItem(key: string) {
      return values.get(key) ?? null
    },
    async setItem(key: string, value: string) {
      values.set(key, value)
    },
    async removeItem(key: string) {
      values.delete(key)
    },
  }
  return { storage, values }
}

function syncNoRemoveStorage() {
  const values = new Map<string, string>()
  const storage: NitroAuthStorage = {
    getItem(key: string) {
      return values.get(key) ?? null
    },
    setItem(key: string, value: string) {
      values.set(key, value)
    },
  }
  return { storage, values }
}

function createResponseContext(
  url: string | URL,
  options: {
    status?: number | undefined
    headers?: Record<string, string> | undefined
    body?: unknown
  } = {},
) {
  const { status = 200, headers, body } = options
  return {
    response: new Response(null, { status, headers }),
    request: {
      url,
      headers: new Headers(),
      body,
      method: 'POST',
      signal: new AbortController().signal,
    },
  }
}

function getOnResponseHook(plugin: ReturnType<typeof lastLoginMethodClient>) {
  const onResponse = plugin.fetchPlugins[0]?.hooks.onResponse
  if (!onResponse) {
    throw new Error('lastLoginMethodClient missing onResponse hook')
  }
  return onResponse
}

describe('lastLoginMethodClient', () => {
  it('records built-in auth methods on 2xx/3xx responses and ignores failures, error redirects, and non-auth routes', async () => {
    const { storage, values } = asyncMemoryStorage()
    const plugin = lastLoginMethodClient({ storage })
    const onResponse = getOnResponseHook(plugin)
    const actions = plugin.getActions()

    expect(await actions.getLastUsedLoginMethod()).toBeNull()
    expect(await actions.isLastUsedLoginMethod('email')).toBe(false)

    await onResponse(createResponseContext('https://api.example/api/auth/sign-in/email'))
    expect(await actions.getLastUsedLoginMethod()).toBe('email')
    expect(await actions.isLastUsedLoginMethod('email')).toBe(true)

    await onResponse(createResponseContext('https://api.example/api/auth/sign-up/email/'))
    expect(await actions.getLastUsedLoginMethod()).toBe('email')

    await onResponse(createResponseContext('https://api.example/api/auth/sign-in/email-otp'))
    expect(await actions.getLastUsedLoginMethod()).toBe('email-otp')

    await onResponse(createResponseContext(new URL('https://api.example/api/auth/callback/google/')))
    expect(await actions.getLastUsedLoginMethod()).toBe('google')
    expect(await actions.isLastUsedLoginMethod('google')).toBe(true)
    expect(await actions.isLastUsedLoginMethod('email')).toBe(false)

    // 302 callback redirects without ?error= record the provider.
    await onResponse(
      createResponseContext('https://api.example/api/auth/callback/github', {
        status: 302,
        headers: { location: 'nitroexample:///dashboard?cookie=session' },
      }),
    )
    expect(await actions.getLastUsedLoginMethod()).toBe('github')

    // 302 callback redirects carrying ?error= must not overwrite the stored method.
    await onResponse(
      createResponseContext('https://api.example/api/auth/callback/apple', {
        status: 302,
        headers: { location: 'nitroexample:///auth?error=access_denied' },
      }),
    )
    expect(await actions.getLastUsedLoginMethod()).toBe('github')

    // SSO callback routes extract the provider segment.
    await onResponse(createResponseContext('https://api.example/api/auth/sso/callback/okta'))
    expect(await actions.getLastUsedLoginMethod()).toBe('okta')

    await onResponse(createResponseContext('https://api.example/api/auth/siwe/verify'))
    expect(await actions.getLastUsedLoginMethod()).toBe('siwe')

    await onResponse(
      createResponseContext('https://api.example/api/auth/passkey/verify-authentication'),
    )
    expect(await actions.getLastUsedLoginMethod()).toBe('passkey')

    // SIWE nonce fetch must not count as a sign-in.
    await onResponse(createResponseContext('https://api.example/api/auth/siwe/nonce'))
    expect(await actions.getLastUsedLoginMethod()).toBe('passkey')

    // Non-2xx/3xx responses must not overwrite the previously recorded method.
    await onResponse(
      createResponseContext('https://api.example/api/auth/sign-in/email', { status: 401 }),
    )
    expect(await actions.getLastUsedLoginMethod()).toBe('passkey')

    // Unrelated endpoints must not alter the recorded method.
    await onResponse(createResponseContext('https://api.example/api/auth/get-session'))
    expect(await actions.getLastUsedLoginMethod()).toBe('passkey')

    // A bare /callback/ without a provider segment does not record "callback".
    await actions.clearLastUsedLoginMethod()
    expect(await actions.getLastUsedLoginMethod()).toBeNull()
    expect(values.has('better-auth_last_login_method')).toBe(false)

    await onResponse(createResponseContext('https://api.example/api/auth/callback/'))
    expect(await actions.getLastUsedLoginMethod()).toBeNull()
  })

  it('records ID-token social sign-ins while ignoring redirect-only social initiation', async () => {
    const { storage } = asyncMemoryStorage()
    const plugin = lastLoginMethodClient({ storage })
    const onResponse = getOnResponseHook(plugin)
    const actions = plugin.getActions()

    await onResponse(
      createResponseContext('https://api.example/api/auth/sign-in/social', {
        body: JSON.stringify({ provider: 'google', callbackURL: '/dashboard' }),
      }),
    )
    expect(await actions.getLastUsedLoginMethod()).toBeNull()

    await onResponse(
      createResponseContext('https://api.example/api/auth/sign-in/social', {
        body: JSON.stringify({ provider: 'apple', idToken: { token: 'id-token' } }),
      }),
    )
    expect(await actions.getLastUsedLoginMethod()).toBe('apple')
  })

  it('supports custom storagePrefix, colon normalization, and sync stores without removeItem', async () => {
    const { storage, values } = syncNoRemoveStorage()
    const plugin = lastLoginMethodClient({
      storage,
      storagePrefix: 'app:tenant',
    })
    const onResponse = getOnResponseHook(plugin)
    const actions = plugin.getActions()

    await onResponse(createResponseContext('https://api.example/api/auth/callback/github'))
    expect(values.get('app_tenant_last_login_method')).toBe('github')
    expect(await actions.getLastUsedLoginMethod()).toBe('github')

    await actions.clearLastUsedLoginMethod()
    expect(values.get('app_tenant_last_login_method')).toBe('')
    expect(await actions.getLastUsedLoginMethod()).toBeNull()
    expect(await actions.isLastUsedLoginMethod('github')).toBe(false)
  })

  it('supports sync and async customResolveMethod callbacks and swallows errors', async () => {
    const { storage: syncStore } = asyncMemoryStorage()
    const syncPlugin = lastLoginMethodClient({
      storage: syncStore,
      customResolveMethod: (url) => {
        const parsed = new URL(url.toString(), 'http://localhost')
        return parsed.pathname.endsWith('/phone-number/verify') ? 'phone' : undefined
      },
    })
    const syncOnResponse = getOnResponseHook(syncPlugin)
    const syncActions = syncPlugin.getActions()

    await syncOnResponse(createResponseContext('https://api.example/api/auth/phone-number/verify'))
    expect(await syncActions.getLastUsedLoginMethod()).toBe('phone')

    const { storage: asyncStore } = asyncMemoryStorage()
    const asyncPlugin = lastLoginMethodClient({
      storage: asyncStore,
      customResolveMethod: async (url) => {
        const parsed = new URL(url.toString(), 'http://localhost')
        if (parsed.pathname.endsWith('/magic-link/verify')) return 'magic-link'
        return null
      },
    })
    const asyncOnResponse = getOnResponseHook(asyncPlugin)
    const asyncActions = asyncPlugin.getActions()

    await asyncOnResponse(createResponseContext('https://api.example/api/auth/sign-in/email'))
    expect(await asyncActions.getLastUsedLoginMethod()).toBeNull()

    await asyncOnResponse(createResponseContext('https://api.example/api/auth/magic-link/verify'))
    expect(await asyncActions.getLastUsedLoginMethod()).toBe('magic-link')
    expect(await asyncActions.isLastUsedLoginMethod('magic-link')).toBe(true)

    const throwingPlugin = lastLoginMethodClient({
      storage: asyncStore,
      customResolveMethod: () => {
        throw new Error('resolver failed')
      },
    })
    await expect(
      getOnResponseHook(throwingPlugin)(
        createResponseContext('https://api.example/api/auth/sign-in/email'),
      ),
    ).resolves.toBeUndefined()

    const rejectingPlugin = lastLoginMethodClient({
      storage: asyncStore,
      customResolveMethod: async () => {
        throw new Error('async resolver failed')
      },
    })
    await expect(
      getOnResponseHook(rejectingPlugin)(
        createResponseContext('https://api.example/api/auth/sign-in/email'),
      ),
    ).resolves.toBeUndefined()
  })

  it('degrades gracefully when storage methods throw', async () => {
    const failingStorage: NitroAuthStorage = {
      async getItem() {
        throw new Error('read failed')
      },
      async setItem() {
        throw new Error('write failed')
      },
      async removeItem() {
        throw new Error('delete failed')
      },
    }
    const plugin = lastLoginMethodClient({ storage: failingStorage })
    const onResponse = getOnResponseHook(plugin)
    const actions = plugin.getActions()

    await expect(
      onResponse(createResponseContext('https://api.example/api/auth/sign-in/email')),
    ).resolves.toBeUndefined()
    await expect(actions.getLastUsedLoginMethod()).resolves.toBeNull()
    await expect(actions.isLastUsedLoginMethod('email')).resolves.toBe(false)
    await expect(actions.clearLastUsedLoginMethod()).resolves.toBeUndefined()
  })

  it('serializes concurrent async storage writes and clears', async () => {
    let stored: string | null = null
    let writeCount = 0
    const slowStorage: NitroAuthStorage = {
      async getItem() {
        return stored
      },
      async setItem(_key, value) {
        writeCount += 1
        const delayMs = writeCount === 1 ? 25 : 2
        await new Promise((resolve) => setTimeout(resolve, delayMs))
        stored = value
      },
      async removeItem() {
        stored = null
      },
    }
    const plugin = lastLoginMethodClient({ storage: slowStorage })
    const onResponse = getOnResponseHook(plugin)
    const actions = plugin.getActions()

    const firstWrite = onResponse(
      createResponseContext('https://api.example/api/auth/sign-in/email'),
    )
    const secondWrite = onResponse(
      createResponseContext('https://api.example/api/auth/callback/google'),
    )
    const clear = actions.clearLastUsedLoginMethod()
    await Promise.all([firstWrite, secondWrite, clear])

    expect(await actions.getLastUsedLoginMethod()).toBeNull()
  })

  it('tracks real Better Auth email sign-ins end-to-end', async () => {
    const { storage } = asyncMemoryStorage()
    const { client, testUser } = await getTestInstance(
      {
        emailAndPassword: { enabled: true },
        plugins: [nitro()],
        trustedOrigins: ['nitroexample://'],
      },
      {
        clientOptions: {
          plugins: [
            nitroClient({
              scheme: 'nitroexample',
              storage,
            }),
            lastLoginMethodClient({ storage }),
          ],
        },
      },
    )

    expect(await client.getLastUsedLoginMethod()).toBeNull()

    const signIn = await client.signIn.email({
      email: testUser.email,
      password: testUser.password,
    })
    expect(signIn.error).toBeNull()

    expect(await client.getLastUsedLoginMethod()).toBe('email')
    expect(await client.isLastUsedLoginMethod('email')).toBe(true)

    await client.clearLastUsedLoginMethod()
    expect(await client.getLastUsedLoginMethod()).toBeNull()
  })

  it.each([false, true] as const)(
    'tracks browser-based signIn.social regardless of plugin order (reversed=%s) and ignores cancelled or link-social flows',
    async (reversed) => {
      const { storage } = asyncMemoryStorage()
      const nitroPlugin = nitroClient({
        scheme: 'nitroexample',
        storage,
      })
      const lastLoginPlugin = lastLoginMethodClient({ storage })
      const plugins = reversed
        ? [lastLoginPlugin, nitroPlugin]
        : [nitroPlugin, lastLoginPlugin]

      const { client, testUser } = await getTestInstance(
        {
          emailAndPassword: { enabled: true },
          socialProviders: {
            google: { clientId: 'test', clientSecret: 'test' },
            github: { clientId: 'test', clientSecret: 'test' },
          },
          plugins: [nitro()],
          trustedOrigins: ['nitroexample://'],
        },
        {
          clientOptions: {
            plugins,
          },
        },
      )

      browserMock.openAuthSessionAsync.mockClear()
      await client.signIn.social({
        provider: 'google',
        callbackURL: '/dashboard',
      })
      expect(await client.getLastUsedLoginMethod()).toBe('google')
      expect(await client.isLastUsedLoginMethod('google')).toBe(true)

      await client.signIn.email({
        email: testUser.email,
        password: testUser.password,
      })
      expect(await client.getLastUsedLoginMethod()).toBe('email')

      // Cancelled social flow preserves prior login method.
      browserMock.openAuthSessionAsync.mockResolvedValueOnce({ type: 'cancel', url: '' })
      await client.signIn.social({
        provider: 'google',
        callbackURL: '/dashboard',
      })
      expect(await client.getLastUsedLoginMethod()).toBe('email')

      // Linking an additional social provider preserves primary login method.
      await client.linkSocial({
        provider: 'github',
        callbackURL: '/dashboard',
      })
      expect(await client.getLastUsedLoginMethod()).toBe('email')
    },
  )
})
