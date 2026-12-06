import { createAuthClient } from 'better-auth/client'
import { createKeychainStorage } from 'better-auth-nitro-ui/adapters/keychain'
import { nitroClient } from 'better-auth-nitro-ui/client'
import { Platform } from 'nitro-ui-core'
import { describe, expect, it } from 'nitro-ui-harness'

const memoryValues = new Map<string, string>()
const memoryStorage = {
  async getItem(key: string) {
    return memoryValues.get(key) ?? null
  },
  async setItem(key: string, value: string) {
    if (value === '') memoryValues.delete(key)
    else memoryValues.set(key, value)
  },
  async removeItem(key: string) {
    memoryValues.delete(key)
  },
}

// Android debug builds can use the real keystore-backed adapter. The iOS
// harness build is unsigned, so iOS exercises the same async storage contract
// with memory storage instead of the data-protection keychain.
const storage = Platform.OS === 'android'
  ? createKeychainStorage({ servicePrefix: 'com.betterauthnitro.example.auth.test' })
  : memoryStorage

const client = createAuthClient({
  baseURL: Platform.select({
    ios: 'http://127.0.0.1:8787/api/auth',
    android: 'http://10.0.2.2:8787/api/auth',
  }),
  plugins: [
    nitroClient({
      scheme: 'authexample',
      storage,
    }),
  ],
})

describe('better-auth example integration', () => {
  it('signs up, restores a session, exposes cookies, and signs out', async () => {
    const email = `nitro-${Date.now()}@example.com`
    const password = 'correct-horse-battery-staple'

    const signUp = await client.signUp.email({
      email,
      password,
      name: 'Nitro Example User',
    })
    expect(signUp.error).toBeNull()

    const session = await client.getSession()
    expect(session.error).toBeNull()
    expect(session.data?.user.email).toBe(email)

    const cookie = await client.getCookie()
    expect(cookie).toContain('better-auth.session_token=')

    const signOut = await client.signOut()
    expect(signOut.error).toBeNull()
    expect(await client.getCookie()).toBe('')
  })
})
