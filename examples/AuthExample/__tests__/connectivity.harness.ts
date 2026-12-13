// Exercises the nitro-network-info wiring that backs connectivity refetch:
// the native module resolves at runtime, emits an initial state, and the
// online manager nitroClient() installs observes it. Transition and teardown
// semantics are covered by the package's unit tests; here we verify the
// native binding and install path on a real device.
import 'better-auth-nitro-ui/shim'
import { createAuthClient } from 'better-auth/client'
import { nitroClient } from 'better-auth-nitro-ui/client'
import { addNetworkStateListener, getNetworkStateAsync } from 'nitro-network-info'
import { Platform } from 'nitro-ui-core'
import { describe, expect, it } from 'nitro-ui-harness'

const kOnlineManager = Symbol.for('better-auth:online-manager')
const memoryValues = new Map<string, string>()

describe('connectivity refetch', () => {
  it('resolves native network state with reachability', async () => {
    const state = await getNetworkStateAsync()
    expect(state.isConnected).toBe(true)
    expect(state.isInternetReachable).toBe(true)
  })

  it('emits an initial network state to new listeners', async () => {
    const initial = await new Promise<boolean>((resolve) => {
      const subscription = addNetworkStateListener((state) => {
        subscription.remove()
        resolve(state.isConnected === true && state.isInternetReachable === true)
      })
    })
    expect(initial).toBe(true)
  })

  it('supports the callable unsubscribe shape', async () => {
    const subscription = addNetworkStateListener(() => {})
    subscription()
  })

  it('installs the online manager when nitroClient() is constructed', async () => {
    createAuthClient({
      baseURL: Platform.select({
        ios: 'http://127.0.0.1:8787/api/auth',
        android: 'http://10.0.2.2:8787/api/auth',
      }),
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
    const manager = Reflect.get(globalThis, kOnlineManager)
    expect(manager).toBeDefined()
    expect(manager.isOnline).toBe(true)
  })
})
