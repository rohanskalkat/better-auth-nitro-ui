// Regression test: NitroUI <= 0.3.x sets `process.env` to a bare string,
// which crashed Better Auth core's logger at module evaluation time with
// "TypeError: right operand of 'in' is not an object". The shim normalizes
// the shape before any better-auth module evaluates.
import 'better-auth-nitro-ui/shim'
import { createAuthClient } from 'better-auth/react'
import { nitroClient } from 'better-auth-nitro-ui/client'
import { describe, expect, it } from 'nitro-ui-harness'

const memoryValues = new Map<string, string>()

describe('better-auth/react import', () => {
  it('evaluates and constructs a client without crashing on the process.env shape', () => {
    const client = createAuthClient({
      baseURL: 'http://127.0.0.1:8787/api/auth',
      plugins: [
        nitroClient({
          scheme: 'authexample',
          storage: {
            async getItem(key: string) {
              return memoryValues.get(key) ?? null
            },
            async setItem(key: string, value: string) {
              memoryValues.set(key, value)
            },
            async removeItem(key: string) {
              memoryValues.delete(key)
            },
          },
        }),
      ],
    })
    expect(client).toBeDefined()
    expect(client.signIn).toBeDefined()
  })
})
