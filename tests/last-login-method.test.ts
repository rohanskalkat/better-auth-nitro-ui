import { getTestInstance } from 'better-auth/test'
import { describe, expect, it } from 'vitest'
import { nitroClient } from '../src/client'
import { nitro } from '../src/index'
import { lastLoginMethodClient } from '../src/plugins/index'
import type { NitroAuthStorage } from '../src/storage'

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

function createResponseContext(url: string, status = 200) {
  return {
    response: new Response(null, { status }),
    request: {
      url,
      headers: new Headers(),
      body: undefined,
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
  it('records built-in auth methods on successful responses and ignores failures or unrelated routes', async () => {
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

    await onResponse(createResponseContext('https://api.example/api/auth/callback/google/'))
    expect(await actions.getLastUsedLoginMethod()).toBe('google')
    expect(await actions.isLastUsedLoginMethod('google')).toBe(true)
    expect(await actions.isLastUsedLoginMethod('email')).toBe(false)

    await onResponse(createResponseContext('https://api.example/api/auth/siwe/verify'))
    expect(await actions.getLastUsedLoginMethod()).toBe('siwe')

    await onResponse(
      createResponseContext('https://api.example/api/auth/passkey/verify-authentication'),
    )
    expect(await actions.getLastUsedLoginMethod()).toBe('passkey')

    // Non-2xx responses must not overwrite the previously recorded method.
    await onResponse(createResponseContext('https://api.example/api/auth/sign-in/email', 401))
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

  it('supports sync and async customResolveMethod callbacks', async () => {
    const { storage } = asyncMemoryStorage()
    const plugin = lastLoginMethodClient({
      storage,
      customResolveMethod: async (url) => {
        const parsed = new URL(url.toString(), 'http://localhost')
        if (parsed.pathname.endsWith('/magic-link/verify')) return 'magic-link'
        return null
      },
    })
    const onResponse = getOnResponseHook(plugin)
    const actions = plugin.getActions()

    await onResponse(createResponseContext('https://api.example/api/auth/sign-in/email'))
    expect(await actions.getLastUsedLoginMethod()).toBeNull()

    await onResponse(createResponseContext('https://api.example/api/auth/magic-link/verify'))
    expect(await actions.getLastUsedLoginMethod()).toBe('magic-link')
    expect(await actions.isLastUsedLoginMethod('magic-link')).toBe(true)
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

  it('tracks real Better Auth client sign-ins end-to-end', async () => {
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
})
