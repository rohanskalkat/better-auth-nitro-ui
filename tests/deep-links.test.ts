import { afterEach, describe, expect, it, vi } from 'vitest'

const linkingMock = vi.hoisted(() => {
  const listeners = new Set<(event: { url: string }) => void>()
  let initialUrl: string | null = null
  let available = true
  let addListenerCalls = 0
  let getInitialUrlCalls = 0
  let moduleReads = 0
  return {
    listeners,
    get initialUrl() {
      return initialUrl
    },
    set initialUrl(value: string | null) {
      initialUrl = value
    },
    get available() {
      return available
    },
    set available(value: boolean) {
      available = value
    },
    get addListenerCalls() {
      return addListenerCalls
    },
    get getInitialUrlCalls() {
      return getInitialUrlCalls
    },
    get moduleReads() {
      return moduleReads
    },
    recordModuleRead() {
      moduleReads += 1
    },
    Linking: {
      async getInitialURL() {
        getInitialUrlCalls += 1
        return initialUrl
      },
      addEventListener(_type: string, listener: (event: { url: string }) => void) {
        addListenerCalls += 1
        listeners.add(listener)
        return { remove: () => listeners.delete(listener) }
      },
    },
    emit(url: string) {
      for (const listener of [...listeners]) {
        listener({ url })
      }
    },
    reset() {
      listeners.clear()
      initialUrl = null
      available = true
      addListenerCalls = 0
      getInitialUrlCalls = 0
      moduleReads = 0
    },
  }
})

vi.mock('nitro-compat', () => ({
  get Linking() {
    linkingMock.recordModuleRead()
    if (!linkingMock.available) {
      throw new Error('unavailable')
    }
    return linkingMock.Linking
  },
}))

import {
  installDeepLinkConsumption,
  mergeDeepLinkCookie,
  resetDeepLinkConsumptionForTests,
} from '../src/deep-links'
import type { ManagedNitroAuthStorage } from '../src/storage'

function memoryManagedStorage(initial?: string, failUpdates = false) {
  const values = new Map<string, string>()
  if (initial !== undefined) values.set('better-auth_cookie', initial)
  const storage: ManagedNitroAuthStorage = {
    async getItem(name: string) {
      return values.get(name) ?? null
    },
    async setItem(name: string, value: string) {
      values.set(name, value)
    },
    async updateItem(name: string, update: (currentValue: string | null) => string) {
      if (failUpdates) {
        return null
      }
      const previousValue = values.get(name) ?? null
      const value = update(previousValue)
      values.set(name, value)
      return { previousValue, value }
    },
  }
  return { storage, values }
}

function parseStoredCookieValue(raw: string | undefined, cookieKey: string): string | undefined {
  if (!raw) return undefined
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const entry: unknown = Reflect.get(parsed, cookieKey)
  if (typeof entry !== 'object' || entry === null) return undefined
  const value: unknown = Reflect.get(entry, 'value')
  return typeof value === 'string' ? value : undefined
}

async function settleAsync() {
  try {
    await import('nitro-compat')
  } catch {
    // Expected when testing unavailable mock state
  }
  await new Promise((resolve) => setTimeout(resolve, 25))
}

const cookiePayload = 'better-auth.session_token=session-value; Path=/; HttpOnly'
const updatedCookiePayload = 'better-auth.session_token=updated-session; Path=/; HttpOnly'

describe('mergeDeepLinkCookie', () => {
  afterEach(() => {
    resetDeepLinkConsumptionForTests()
    linkingMock.reset()
  })

  it('merges cookies from trusted same-scheme links and preserves existing cookies', async () => {
    const existing = JSON.stringify({
      'better-auth.session_data': { value: 'cached-data', expires: null },
    })
    const { storage, values } = memoryManagedStorage(existing)
    const result = await mergeDeepLinkCookie(
      `example://auth?cookie=${encodeURIComponent(cookiePayload)}`,
      'example',
      storage,
      'better-auth_cookie',
    )
    expect(result).toEqual({ written: true, sessionChanged: true })
    const raw = values.get('better-auth_cookie')
    expect(parseStoredCookieValue(raw, 'better-auth.session_token')).toBe('session-value')
    expect(parseStoredCookieValue(raw, 'better-auth.session_data')).toBe('cached-data')
  })

  it('reports sessionChanged false when the session token value is unchanged', async () => {
    const initial = JSON.stringify({
      'better-auth.session_token': { value: 'session-value', expires: null },
    })
    const { storage } = memoryManagedStorage(initial)
    const result = await mergeDeepLinkCookie(
      `example://auth?cookie=${encodeURIComponent(cookiePayload)}`,
      'example',
      storage,
      'better-auth_cookie',
    )
    expect(result).toEqual({ written: true, sessionChanged: false })
  })

  it('rejects foreign schemes, non-Better-Auth cookies, missing cookies, malformed URLs, and invalid schemes', async () => {
    const { storage, values } = memoryManagedStorage()
    const trusted = `example://auth?cookie=${encodeURIComponent(cookiePayload)}`

    expect(
      await mergeDeepLinkCookie(
        trusted.replace('example://', 'evil://'),
        'example',
        storage,
        'better-auth_cookie',
      ),
    ).toEqual({ written: false, sessionChanged: false })

    expect(
      await mergeDeepLinkCookie(
        `example://auth?cookie=${encodeURIComponent('other_cookie=value; Path=/')}`,
        'example',
        storage,
        'better-auth_cookie',
      ),
    ).toEqual({ written: false, sessionChanged: false })

    expect(
      await mergeDeepLinkCookie('example://auth', 'example', storage, 'better-auth_cookie'),
    ).toEqual({ written: false, sessionChanged: false })

    expect(
      await mergeDeepLinkCookie('::not a url', 'example', storage, 'better-auth_cookie'),
    ).toEqual({ written: false, sessionChanged: false })

    expect(
      await mergeDeepLinkCookie(trusted, 'example://', storage, 'better-auth_cookie'),
    ).toEqual({ written: false, sessionChanged: false })

    expect(
      await mergeDeepLinkCookie(trusted, 'example:', storage, 'better-auth_cookie'),
    ).toEqual({ written: false, sessionChanged: false })

    expect(values.size).toBe(0)
  })

  it('supports custom cookiePrefix and normalizes mixed-case and whitespace-padded schemes', async () => {
    const { storage, values } = memoryManagedStorage()
    const customCookie = 'myapp.session_token=custom-value; Path=/; HttpOnly'
    expect(
      await mergeDeepLinkCookie(
        `MyApp://auth?cookie=${encodeURIComponent(customCookie)}`,
        '  MyApp  ',
        storage,
        'better-auth_cookie',
        'myapp',
      ),
    ).toEqual({ written: true, sessionChanged: true })
    expect(parseStoredCookieValue(values.get('better-auth_cookie'), 'myapp.session_token')).toBe(
      'custom-value',
    )

    const lowerResult = await mergeDeepLinkCookie(
      `myapp://auth?cookie=${encodeURIComponent('myapp.session_token=second-value; Path=/')}`,
      'MyApp',
      storage,
      'better-auth_cookie',
      ['better-auth', 'myapp'],
    )
    expect(lowerResult).toEqual({ written: true, sessionChanged: true })

    expect(
      await mergeDeepLinkCookie(
        `myapp://auth?cookie=${encodeURIComponent(customCookie)}`,
        '   ',
        storage,
        'better-auth_cookie',
        'myapp',
      ),
    ).toEqual({ written: false, sessionChanged: false })
  })

  it('returns written false when storage update fails', async () => {
    const { storage } = memoryManagedStorage(undefined, true)
    const result = await mergeDeepLinkCookie(
      `example://auth?cookie=${encodeURIComponent(cookiePayload)}`,
      'example',
      storage,
      'better-auth_cookie',
    )
    expect(result).toEqual({ written: false, sessionChanged: false })
  })
})

describe('installDeepLinkConsumption', () => {
  afterEach(() => {
    resetDeepLinkConsumptionForTests()
    linkingMock.reset()
  })

  it('consumes the cold-start link once and does not replay it across re-installs', async () => {
    linkingMock.initialUrl = `example://auth?cookie=${encodeURIComponent(cookiePayload)}`
    const { storage, values } = memoryManagedStorage()
    const notify = vi.fn()
    installDeepLinkConsumption({
      nativeScheme: 'example',
      storage,
      cookieName: 'better-auth_cookie',
      notify,
    })
    await vi.waitFor(() => {
      expect(
        parseStoredCookieValue(values.get('better-auth_cookie'), 'better-auth.session_token'),
      ).toBe('session-value')
    })
    expect(notify).toHaveBeenCalledTimes(1)

    // Simulate sign-out clearing storage and creating a new auth client instance.
    values.set('better-auth_cookie', '{}')
    notify.mockClear()
    installDeepLinkConsumption({
      nativeScheme: 'example',
      storage,
      cookieName: 'better-auth_cookie',
      notify,
    })
    await vi.waitFor(() => {
      expect(linkingMock.getInitialUrlCalls).toBe(2)
    })
    await settleAsync()
    expect(values.get('better-auth_cookie')).toBe('{}')
    expect(notify).not.toHaveBeenCalled()
  })

  it('consumes warm links, skips unchanged or untrusted links, and replaces prior listeners on re-install', async () => {
    const { storage, values } = memoryManagedStorage()
    const notify1 = vi.fn()
    installDeepLinkConsumption({
      nativeScheme: 'example',
      storage,
      cookieName: 'better-auth_cookie',
      notify: notify1,
    })
    await vi.waitFor(() => {
      expect(linkingMock.listeners.size).toBe(1)
    })

    const notify2 = vi.fn()
    installDeepLinkConsumption({
      nativeScheme: 'example',
      storage,
      cookieName: 'better-auth_cookie',
      notify: notify2,
    })
    await vi.waitFor(() => {
      expect(linkingMock.addListenerCalls).toBe(2)
      expect(linkingMock.listeners.size).toBe(1)
    })

    linkingMock.emit(`evil://auth?cookie=${encodeURIComponent(cookiePayload)}`)
    linkingMock.emit(`example://auth?cookie=${encodeURIComponent('unrelated=1')}`)
    await settleAsync()
    expect(values.size).toBe(0)

    linkingMock.emit(`example://auth?cookie=${encodeURIComponent(cookiePayload)}`)
    await vi.waitFor(() => {
      expect(notify2).toHaveBeenCalledTimes(1)
    })
    expect(notify1).not.toHaveBeenCalled()
    expect(
      parseStoredCookieValue(values.get('better-auth_cookie'), 'better-auth.session_token'),
    ).toBe('session-value')

    // Re-emitting the identical session token does not re-notify.
    linkingMock.emit(`example://auth?cookie=${encodeURIComponent(cookiePayload)}`)
    await settleAsync()
    expect(notify2).toHaveBeenCalledTimes(1)

    // Updating to a new session token notifies again.
    linkingMock.emit(`example://auth?cookie=${encodeURIComponent(updatedCookiePayload)}`)
    await vi.waitFor(() => {
      expect(notify2).toHaveBeenCalledTimes(2)
    })
  })

  it('cancels pending setup when cleaned up before Linking loads and removes registered listeners', async () => {
    const { storage, values } = memoryManagedStorage()
    const notify = vi.fn()
    const cleanupEarly = installDeepLinkConsumption({
      nativeScheme: 'example',
      storage,
      cookieName: 'better-auth_cookie',
      notify,
    })
    cleanupEarly()
    await settleAsync()
    expect(linkingMock.addListenerCalls).toBe(0)
    expect(linkingMock.listeners.size).toBe(0)

    const cleanup = installDeepLinkConsumption({
      nativeScheme: 'example',
      storage,
      cookieName: 'better-auth_cookie',
      notify,
    })
    await vi.waitFor(() => {
      expect(linkingMock.listeners.size).toBe(1)
    })
    cleanup()
    expect(linkingMock.listeners.size).toBe(0)

    linkingMock.emit(`example://auth?cookie=${encodeURIComponent(cookiePayload)}`)
    await settleAsync()
    expect(values.size).toBe(0)
    expect(notify).not.toHaveBeenCalled()
  })

  it('swallows notify errors on warm links', async () => {
    const { storage, values } = memoryManagedStorage()
    const notify = vi.fn(() => {
      throw new Error('notify boom')
    })
    installDeepLinkConsumption({
      nativeScheme: 'example',
      storage,
      cookieName: 'better-auth_cookie',
      notify,
    })
    await vi.waitFor(() => {
      expect(linkingMock.listeners.size).toBe(1)
    })

    linkingMock.emit(`example://auth?cookie=${encodeURIComponent(cookiePayload)}`)
    await vi.waitFor(() => {
      expect(notify).toHaveBeenCalledTimes(1)
    })
    expect(
      parseStoredCookieValue(values.get('better-auth_cookie'), 'better-auth.session_token'),
    ).toBe('session-value')
  })

  it('does nothing when nitro-compat is unavailable or nativeScheme is invalid', async () => {
    linkingMock.available = false
    const { storage } = memoryManagedStorage()
    const notify = vi.fn()
    installDeepLinkConsumption({
      nativeScheme: 'example',
      storage,
      cookieName: 'better-auth_cookie',
      notify,
    })
    await vi.waitFor(() => {
      expect(linkingMock.moduleReads).toBe(1)
    })
    expect(linkingMock.listeners.size).toBe(0)
    expect(notify).not.toHaveBeenCalled()

    linkingMock.available = true
    const cleanupInvalid = installDeepLinkConsumption({
      nativeScheme: 'example://',
      storage,
      cookieName: 'better-auth_cookie',
      notify,
    })
    cleanupInvalid()
    await settleAsync()
    expect(linkingMock.addListenerCalls).toBe(0)
  })
})
