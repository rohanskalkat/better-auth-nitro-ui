import { describe, expect, it, vi } from 'vitest'

const keychainFake = vi.hoisted(() => {
  const values = new Map<string, { username: string; password: string }>()
  return {
    values,
    getGenericPassword: vi.fn(async (options?: { service?: string }) => {
      const service = options?.service ?? ''
      const value = values.get(service)
      return value ? { service, ...value } : false
    }),
    setGenericPassword: vi.fn(async (username: string, password: string, options?: { service?: string }) => {
      const service = options?.service ?? ''
      values.set(service, { username, password })
      return { service }
    }),
    resetGenericPassword: vi.fn(async (options?: { service?: string }) => {
      return values.delete(options?.service ?? '')
    }),
  }
})

vi.mock('nitro-keychain', () => keychainFake)

import { createKeychainStorage } from '../src/adapters/keychain'
import { createManagedStorage, normalizeCookieName } from '../src/storage'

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

describe('storage contract and managed storage', () => {
  it('normalizes cookie names for native stores', () => {
    expect(normalizeCookieName('better-auth:session_token')).toBe('better-auth_session_token')
  })

  it('round-trips ordinary values', async () => {
    const backing = memoryStorage()
    const storage = createManagedStorage(backing)
    await storage.setItem('cookie', 'value')
    expect(await storage.getItem('cookie')).toBe('value')
  })

  it('round-trips chunked unicode values', async () => {
    const backing = memoryStorage()
    const storage = createManagedStorage(backing)
    const value = 'é🚀'.repeat(1000)
    await storage.setItem('cookie', value)
    expect(await storage.getItem('cookie')).toBe(value)
    expect(backing.values.get('cookie')).toContain('\u0001ba-chunks:')
  })


  it('reads legacy unslotted chunk values', async () => {
    const backing = memoryStorage()
    const value = 'x'.repeat(2000)
    backing.values.set('cookie', '\u0001ba-chunks:2')
    backing.values.set('cookie.0', value.slice(0, 1800))
    backing.values.set('cookie.1', value.slice(1800))
    const storage = createManagedStorage(backing)
    expect(await storage.getItem('cookie')).toBe(value)
  })

  it('uses slotted chunks and removes obsolete chunks when shrinking', async () => {
    const backing = memoryStorage()
    const storage = createManagedStorage(backing)
    const large = 'x'.repeat(2000)
    await storage.setItem('cookie', large)
    expect(await storage.getItem('cookie')).toBe(large)
    expect(backing.values.get('cookie')).toMatch(/^\u0001ba-chunks:2:0$/)
    expect(backing.values.has('cookie.0.0')).toBe(true)

    await storage.setItem('cookie', 'small')
    expect(await storage.getItem('cookie')).toBe('small')
    expect(backing.values.get('cookie')).toBe('small')
    expect(backing.values.has('cookie.0.0')).toBe(false)
    expect(backing.values.has('cookie.0.1')).toBe(false)
  })

  it('falls back to the previous complete chunk slot after an interrupted write', async () => {
    const backing = memoryStorage()
    const storage = createManagedStorage(backing)
    const first = 'a'.repeat(2000)
    const second = 'b'.repeat(2000)
    await storage.setItem('cookie', first)
    await storage.setItem('cookie', second)
    expect(backing.values.get('cookie')).toBe('\u0001ba-chunks:2:1:2')

    backing.values.delete('cookie.1.0')
    expect(await storage.getItem('cookie')).toBe(first)
  })

  it('serializes updates for the same key', async () => {
    const backing = memoryStorage()
    const storage = createManagedStorage(backing)
    await storage.setItem('counter', '0')
    await Promise.all(
      Array.from({ length: 20 }, () =>
        storage.updateItem('counter', (current) => String(Number(current ?? '0') + 1)),
      ),
    )
    expect(await storage.getItem('counter')).toBe('20')
  })
})

describe('keychain adapter', () => {
  it('stores Better Auth values as credential passwords', async () => {
    keychainFake.values.clear()
    const storage = createKeychainStorage()
    await storage.setItem('better-auth_cookie', 'secret')
    expect(await storage.getItem('better-auth_cookie')).toBe('secret')
    const key = 'better-auth-nitro-ui.better-auth_cookie'
    expect(keychainFake.values.get(key)).toEqual({
      username: 'better-auth',
      password: 'secret',
    })
  })

  it('treats empty writes as deletion', async () => {
    keychainFake.values.clear()
    const storage = createKeychainStorage()
    await storage.setItem('key', 'secret')
    await storage.setItem('key', '')
    expect(await storage.getItem('key')).toBeNull()
  })


  it('maps Unicode keys deterministically to ASCII service names', async () => {
    keychainFake.values.clear()
    const storage = createKeychainStorage()
    await storage.setItem('better-auth:üñï', 'secret')
    expect(keychainFake.setGenericPassword).toHaveBeenLastCalledWith(
      'better-auth',
      'secret',
      expect.objectContaining({ service: 'better-auth-nitro-ui.better-auth%3A%C3%BC%C3%B1%C3%AF' }),
    )
    expect(await storage.getItem('better-auth:üñï')).toBe('secret')
  })

  it('passes through keychain options without allowing service override', async () => {
    keychainFake.values.clear()
    keychainFake.setGenericPassword.mockClear()
    const storage = createKeychainStorage({
      cloudSync: true,
      accessGroup: 'group.example',
      authenticationPrompt: { title: 'Unlock auth' },
    })
    await storage.setItem('key', 'secret')
    expect(keychainFake.setGenericPassword).toHaveBeenLastCalledWith(
      'better-auth',
      'secret',
      expect.objectContaining({
        service: 'better-auth-nitro-ui.key',
        cloudSync: true,
        accessGroup: 'group.example',
        authenticationPrompt: { title: 'Unlock auth' },
      }),
    )
  })

  it('propagates keychain read errors', async () => {
    keychainFake.getGenericPassword.mockRejectedValueOnce(new Error('keychain unavailable'))
    const storage = createKeychainStorage()
    await expect(storage.getItem('key')).rejects.toThrow('keychain unavailable')
  })
})

describe('managed storage degradation', () => {
  function flakyStorage() {
    const backing = memoryStorage()
    const flags = { read: false, write: false }
    return {
      flags,
      values: backing.values,
      async getItem(key: string) {
        if (flags.read) throw new Error('store unavailable')
        return backing.getItem(key)
      },
      async setItem(key: string, value: string) {
        if (flags.write) throw new Error('store unavailable')
        return backing.setItem(key, value)
      },
      async removeItem(key: string) {
        if (flags.write) throw new Error('store unavailable')
        return backing.removeItem(key)
      },
    }
  }

  it('degrades read failures to a cache miss instead of rejecting', async () => {
    const backing = flakyStorage()
    backing.flags.read = true
    const storage = createManagedStorage(backing)
    await expect(storage.getItem('degrade-read')).resolves.toBeNull()
  })

  it('degrades write failures to a no-op instead of rejecting', async () => {
    const backing = flakyStorage()
    backing.flags.write = true
    const storage = createManagedStorage(backing)
    await expect(storage.setItem('degrade-write', 'value')).resolves.toBeUndefined()
    expect(backing.values.has('degrade-write')).toBe(false)
  })

  it('recovers once the backing store recovers instead of wedging the queue', async () => {
    const backing = flakyStorage()
    backing.flags.write = true
    const storage = createManagedStorage(backing)
    await storage.setItem('degrade-recover', 'value')
    expect(backing.values.has('degrade-recover')).toBe(false)
    backing.flags.write = false
    await storage.setItem('degrade-recover', 'value')
    expect(await storage.getItem('degrade-recover')).toBe('value')
  })

  it('degrades updateItem failures to null and keeps serving the key', async () => {
    const backing = flakyStorage()
    backing.flags.write = true
    const storage = createManagedStorage(backing)
    await expect(storage.updateItem('degrade-update', () => 'next')).resolves.toBeNull()
    backing.flags.write = false
    const update = await storage.updateItem('degrade-update', () => 'next')
    expect(update?.value).toBe('next')
  })

  it('logs each degradation error only once per key', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const backing = flakyStorage()
      backing.flags.read = true
      const storage = createManagedStorage(backing)
      await storage.getItem('degrade-dedup')
      await storage.getItem('degrade-dedup')
      const keyErrors = spy.mock.calls.filter(([message]) =>
        typeof message === 'string' && message.includes('degrade-dedup'),
      )
      expect(keyErrors).toHaveLength(1)
    } finally {
      spy.mockRestore()
    }
  })

  it('skips multi-chunk writes entirely when the pre-read fails', async () => {
    const backing = flakyStorage()
    backing.flags.read = true
    const storage = createManagedStorage(backing)
    await storage.setItem('degrade-big', 'x'.repeat(4000))
    expect(backing.values.size).toBe(0)
  })

  it('still writes single-chunk values with a null base when the pre-read fails', async () => {
    const backing = flakyStorage()
    backing.flags.read = true
    const storage = createManagedStorage(backing)
    await storage.setItem('degrade-small', 'value')
    expect(backing.values.get('degrade-small')).toBe('value')
  })
})
