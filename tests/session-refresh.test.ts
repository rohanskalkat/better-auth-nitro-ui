import { afterEach, describe, expect, it, vi } from 'vitest'

const appStateMock = vi.hoisted(() => {
  const listeners = new Set<(state: string) => void>()
  let available = true
  let currentState: string | null = null
  let throwOnAddListener = false
  let addListenerCalls = 0
  let moduleReads = 0
  return {
    listeners,
    get available() {
      return available
    },
    set available(value: boolean) {
      available = value
    },
    get currentState() {
      return currentState
    },
    set currentState(value: string | null) {
      currentState = value
    },
    get throwOnAddListener() {
      return throwOnAddListener
    },
    set throwOnAddListener(value: boolean) {
      throwOnAddListener = value
    },
    get addListenerCalls() {
      return addListenerCalls
    },
    get moduleReads() {
      return moduleReads
    },
    recordModuleRead() {
      moduleReads += 1
    },
    AppState: {
      get currentState() {
        return currentState
      },
      addEventListener(_type: string, listener: (state: string) => void) {
        addListenerCalls += 1
        if (throwOnAddListener) {
          throw new Error('listener failure')
        }
        listeners.add(listener)
        return {
          remove: () => {
            listeners.delete(listener)
          },
        }
      },
    },
    emit(state: string) {
      currentState = state
      for (const listener of [...listeners]) {
        listener(state)
      }
    },
    reset() {
      listeners.clear()
      available = true
      currentState = null
      throwOnAddListener = false
      addListenerCalls = 0
      moduleReads = 0
    },
  }
})

const networkInfoMock = vi.hoisted(() => {
  type EmittedState = { type?: string; isConnected?: boolean; isInternetReachable?: boolean }
  const listeners = new Set<(state: EmittedState) => void>()
  let available = true
  let throwOnAddListener = false
  let addListenerCalls = 0
  let moduleReads = 0
  return {
    listeners,
    get available() {
      return available
    },
    set available(value: boolean) {
      available = value
    },
    get throwOnAddListener() {
      return throwOnAddListener
    },
    set throwOnAddListener(value: boolean) {
      throwOnAddListener = value
    },
    get addListenerCalls() {
      return addListenerCalls
    },
    get moduleReads() {
      return moduleReads
    },
    recordModuleRead() {
      moduleReads += 1
    },
    // The real NetworkSubscription is a callable unsubscribe AND an object
    // with remove() — model both so tests exercise the dual shape.
    addNetworkStateListener(listener: (state: EmittedState) => void) {
      addListenerCalls += 1
      if (throwOnAddListener) {
        throw new Error('listener failure')
      }
      listeners.add(listener)
      const remove = (): void => {
        listeners.delete(listener)
      }
      return Object.assign(remove, { remove })
    },
    emit(state: EmittedState) {
      for (const listener of [...listeners]) {
        listener(state)
      }
    },
    reset() {
      listeners.clear()
      available = true
      throwOnAddListener = false
      addListenerCalls = 0
      moduleReads = 0
    },
  }
})

vi.mock('nitro-compat', () => ({
  get AppState() {
    appStateMock.recordModuleRead()
    if (!appStateMock.available) {
      throw new Error('unavailable')
    }
    return appStateMock.AppState
  },
}))

vi.mock('nitro-network-info', () => ({
  get addNetworkStateListener() {
    networkInfoMock.recordModuleRead()
    if (!networkInfoMock.available) {
      throw new Error('unavailable')
    }
    return networkInfoMock.addNetworkStateListener
  },
}))

import {
  getInstalledNitroFocusManagerForTests,
  getInstalledNitroOnlineManagerForTests,
  installNitroFocusManager,
  installNitroOnlineManager,
  uninstallNitroFocusManagerForTests,
  uninstallNitroOnlineManagerForTests,
} from '../src/session-refresh'

const kFocusManager = Symbol.for('better-auth:focus-manager')
const kOnlineManager = Symbol.for('better-auth:online-manager')

async function settleAsync() {
  try {
    await import('nitro-compat')
  } catch {
    // Expected when testing unavailable mock state
  }
  await new Promise((resolve) => setTimeout(resolve, 25))
}

async function settleNetworkAsync() {
  try {
    await import('nitro-network-info')
  } catch {
    // Expected when testing unavailable mock state
  }
  await new Promise((resolve) => setTimeout(resolve, 25))
}

describe('installNitroFocusManager', () => {
  afterEach(() => {
    uninstallNitroFocusManagerForTests()
    appStateMock.reset()
  })

  it('replaces the global focus manager exactly once', () => {
    installNitroFocusManager()
    const first = getInstalledNitroFocusManagerForTests()
    expect(first).toBeDefined()
    expect(Reflect.get(globalThis, kFocusManager)).toBe(first)
    installNitroFocusManager()
    expect(getInstalledNitroFocusManagerForTests()).toBe(first)
    expect(Reflect.get(globalThis, kFocusManager)).toBe(first)
  })

  it('fires focus events only on transitions into the foreground', async () => {
    installNitroFocusManager()
    const manager = getInstalledNitroFocusManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((focused) => {
      events.push(focused)
    })
    manager.setup()
    await vi.waitFor(() => {
      expect(appStateMock.listeners.size).toBe(1)
    })

    // The app starts foregrounded when currentState is unknown/null, so the
    // first active transition is not a foreground *return* and must not fire.
    appStateMock.emit('active')
    expect(events).toEqual([])

    appStateMock.emit('inactive')
    appStateMock.emit('background')
    expect(events).toEqual([])

    appStateMock.emit('active')
    expect(events).toEqual([true])

    // Repeated active signals without a backgrounding are not transitions.
    appStateMock.emit('active')
    expect(events).toEqual([true])
  })

  it('fires focus on macOS window refocus transitions (active -> inactive -> active)', async () => {
    appStateMock.currentState = 'active'
    installNitroFocusManager()
    const manager = getInstalledNitroFocusManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((focused) => {
      events.push(focused)
    })
    manager.setup()
    await vi.waitFor(() => {
      expect(appStateMock.listeners.size).toBe(1)
    })

    appStateMock.emit('inactive')
    expect(events).toEqual([])

    appStateMock.emit('active')
    expect(events).toEqual([true])

    appStateMock.emit('active')
    expect(events).toEqual([true])
  })

  it('uses initial AppState.currentState when launched in the background', async () => {
    appStateMock.currentState = 'background'
    installNitroFocusManager()
    const manager = getInstalledNitroFocusManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((focused) => {
      events.push(focused)
    })
    manager.setup()
    await vi.waitFor(() => {
      expect(appStateMock.listeners.size).toBe(1)
    })

    appStateMock.emit('active')
    expect(events).toEqual([true])
  })

  it('ref-counts overlapping setup callers and makes cleanup idempotent', async () => {
    installNitroFocusManager()
    const manager = getInstalledNitroFocusManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((focused) => {
      events.push(focused)
    })

    const cleanup1 = manager.setup()
    const cleanup2 = manager.setup()
    await vi.waitFor(() => {
      expect(appStateMock.listeners.size).toBe(1)
    })
    expect(appStateMock.addListenerCalls).toBe(1)

    // First cleanup and repeated calls must keep the second setup alive.
    cleanup1()
    cleanup1()
    expect(appStateMock.listeners.size).toBe(1)

    appStateMock.emit('background')
    appStateMock.emit('active')
    expect(events).toEqual([true])

    cleanup2()
    expect(appStateMock.listeners.size).toBe(0)

    appStateMock.emit('background')
    appStateMock.emit('active')
    expect(events).toEqual([true])
  })

  it('does not attach a listener if cleaned up before the dynamic import resolves', async () => {
    installNitroFocusManager()
    const manager = getInstalledNitroFocusManagerForTests()
    if (!manager) throw new Error('manager missing')

    const cleanup = manager.setup()
    cleanup()
    await settleAsync()

    expect(appStateMock.addListenerCalls).toBe(0)
    expect(appStateMock.listeners.size).toBe(0)
  })

  it('ignores stale pending imports across setup -> cleanup -> setup', async () => {
    installNitroFocusManager()
    const manager = getInstalledNitroFocusManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((focused) => {
      events.push(focused)
    })

    const cleanup1 = manager.setup()
    cleanup1()
    const cleanup2 = manager.setup()
    await vi.waitFor(() => {
      expect(appStateMock.listeners.size).toBe(1)
    })

    expect(appStateMock.addListenerCalls).toBe(1)
    appStateMock.emit('background')
    appStateMock.emit('active')
    expect(events).toEqual([true])

    cleanup2()
    expect(appStateMock.listeners.size).toBe(0)
  })

  it('stays quiet when nitro-compat is unavailable or addEventListener throws', async () => {
    appStateMock.available = false
    installNitroFocusManager()
    const manager = getInstalledNitroFocusManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((focused) => {
      events.push(focused)
    })

    const cleanupUnavailable = manager.setup()
    await vi.waitFor(() => {
      expect(appStateMock.moduleReads).toBe(1)
    })
    expect(appStateMock.addListenerCalls).toBe(0)
    expect(appStateMock.listeners.size).toBe(0)
    cleanupUnavailable()

    appStateMock.available = true
    appStateMock.throwOnAddListener = true
    const cleanupThrowing = manager.setup()
    await vi.waitFor(() => {
      expect(appStateMock.addListenerCalls).toBe(1)
    })
    expect(appStateMock.listeners.size).toBe(0)
    cleanupThrowing()

    expect(events).toEqual([])
  })

  it('removes active subscriptions and global symbol on test uninstall', async () => {
    installNitroFocusManager()
    const manager = getInstalledNitroFocusManagerForTests()
    if (!manager) throw new Error('manager missing')
    manager.setup()
    await vi.waitFor(() => {
      expect(appStateMock.listeners.size).toBe(1)
    })

    uninstallNitroFocusManagerForTests()
    expect(appStateMock.listeners.size).toBe(0)
    expect(getInstalledNitroFocusManagerForTests()).toBeUndefined()
    expect(Reflect.get(globalThis, kFocusManager)).toBeUndefined()
  })
})

describe('installNitroOnlineManager', () => {
  afterEach(() => {
    uninstallNitroOnlineManagerForTests()
    networkInfoMock.reset()
  })

  it('replaces the global online manager exactly once', () => {
    installNitroOnlineManager()
    const first = getInstalledNitroOnlineManagerForTests()
    expect(first).toBeDefined()
    expect(Reflect.get(globalThis, kOnlineManager)).toBe(first)
    installNitroOnlineManager()
    expect(getInstalledNitroOnlineManagerForTests()).toBe(first)
    expect(Reflect.get(globalThis, kOnlineManager)).toBe(first)
  })

  it('starts online and fires only on isInternetReachable transitions', async () => {
    installNitroOnlineManager()
    const manager = getInstalledNitroOnlineManagerForTests()
    if (!manager) throw new Error('manager missing')
    expect(manager.isOnline).toBe(true)
    const events: boolean[] = []
    manager.subscribe((online) => {
      events.push(online)
    })
    manager.setup()
    await vi.waitFor(() => {
      expect(networkInfoMock.listeners.size).toBe(1)
    })

    // Already online: a reachable emission is not a transition.
    networkInfoMock.emit({ isInternetReachable: true })
    expect(events).toEqual([])

    networkInfoMock.emit({ isInternetReachable: false })
    expect(events).toEqual([false])
    expect(manager.isOnline).toBe(false)

    networkInfoMock.emit({ isInternetReachable: false })
    expect(events).toEqual([false])

    networkInfoMock.emit({ isInternetReachable: true })
    expect(events).toEqual([false, true])
    expect(manager.isOnline).toBe(true)

    // Undefined reachability (e.g. absent isInternetReachable) reads offline.
    networkInfoMock.emit({})
    expect(events).toEqual([false, true, false])
  })

  it('treats connected-but-unreachable states as offline', async () => {
    installNitroOnlineManager()
    const manager = getInstalledNitroOnlineManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((online) => {
      events.push(online)
    })
    manager.setup()
    await vi.waitFor(() => {
      expect(networkInfoMock.listeners.size).toBe(1)
    })

    // Captive portal / unvalidated network: isConnected is true but
    // isInternetReachable is false — upstream expo treats this as offline.
    networkInfoMock.emit({ type: 'WIFI', isConnected: true, isInternetReachable: false })
    expect(events).toEqual([false])
    expect(manager.isOnline).toBe(false)
  })

  it('stops delivering events to listeners removed via subscribe() unsubscribe', async () => {
    installNitroOnlineManager()
    const manager = getInstalledNitroOnlineManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    const unsubscribe = manager.subscribe((online) => {
      events.push(online)
    })
    manager.setup()
    await vi.waitFor(() => {
      expect(networkInfoMock.listeners.size).toBe(1)
    })

    networkInfoMock.emit({ isInternetReachable: false })
    expect(events).toEqual([false])

    unsubscribe()
    networkInfoMock.emit({ isInternetReachable: true })
    expect(events).toEqual([false])
    // isOnline still tracks the network even with no subscribers.
    expect(manager.isOnline).toBe(true)
  })

  it('restores online when a later setup fails after a previous offline session', async () => {
    installNitroOnlineManager()
    const manager = getInstalledNitroOnlineManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((online) => {
      events.push(online)
    })

    const cleanup = manager.setup()
    await vi.waitFor(() => {
      expect(networkInfoMock.listeners.size).toBe(1)
    })
    networkInfoMock.emit({ isInternetReachable: false })
    expect(manager.isOnline).toBe(false)
    cleanup()

    // Module now unavailable: setup fails to bind and must restore online
    // rather than leaving isOnline stuck at false.
    networkInfoMock.available = false
    const cleanupUnavailable = manager.setup()
    await vi.waitFor(() => {
      expect(manager.isOnline).toBe(true)
    })
    expect(events).toEqual([false, true])
    cleanupUnavailable()
  })

  it('ref-counts overlapping setup callers and makes cleanup idempotent', async () => {
    installNitroOnlineManager()
    const manager = getInstalledNitroOnlineManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((online) => {
      events.push(online)
    })

    const cleanup1 = manager.setup()
    const cleanup2 = manager.setup()
    await vi.waitFor(() => {
      expect(networkInfoMock.listeners.size).toBe(1)
    })
    expect(networkInfoMock.addListenerCalls).toBe(1)

    // First cleanup and repeated calls must keep the second setup alive.
    cleanup1()
    cleanup1()
    expect(networkInfoMock.listeners.size).toBe(1)

    networkInfoMock.emit({ isInternetReachable: false })
    expect(events).toEqual([false])

    cleanup2()
    expect(networkInfoMock.listeners.size).toBe(0)

    networkInfoMock.emit({ isInternetReachable: true })
    expect(events).toEqual([false])
  })

  it('does not attach a listener if cleaned up before the dynamic import resolves', async () => {
    installNitroOnlineManager()
    const manager = getInstalledNitroOnlineManagerForTests()
    if (!manager) throw new Error('manager missing')

    const cleanup = manager.setup()
    cleanup()
    await settleNetworkAsync()

    expect(networkInfoMock.addListenerCalls).toBe(0)
    expect(networkInfoMock.listeners.size).toBe(0)
  })

  it('ignores stale pending imports across setup -> cleanup -> setup', async () => {
    installNitroOnlineManager()
    const manager = getInstalledNitroOnlineManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((online) => {
      events.push(online)
    })

    const cleanup1 = manager.setup()
    cleanup1()
    const cleanup2 = manager.setup()
    await vi.waitFor(() => {
      expect(networkInfoMock.listeners.size).toBe(1)
    })

    expect(networkInfoMock.addListenerCalls).toBe(1)
    networkInfoMock.emit({ isInternetReachable: false })
    expect(events).toEqual([false])

    cleanup2()
    expect(networkInfoMock.listeners.size).toBe(0)
  })

  it('stays online and quiet when nitro-network-info is unavailable or addNetworkStateListener throws', async () => {
    networkInfoMock.available = false
    installNitroOnlineManager()
    const manager = getInstalledNitroOnlineManagerForTests()
    if (!manager) throw new Error('manager missing')
    const events: boolean[] = []
    manager.subscribe((online) => {
      events.push(online)
    })

    const cleanupUnavailable = manager.setup()
    await vi.waitFor(() => {
      expect(networkInfoMock.moduleReads).toBe(1)
    })
    expect(networkInfoMock.addListenerCalls).toBe(0)
    expect(networkInfoMock.listeners.size).toBe(0)
    cleanupUnavailable()

    networkInfoMock.available = true
    networkInfoMock.throwOnAddListener = true
    const cleanupThrowing = manager.setup()
    await vi.waitFor(() => {
      expect(networkInfoMock.addListenerCalls).toBe(1)
    })
    expect(networkInfoMock.listeners.size).toBe(0)
    cleanupThrowing()

    expect(manager.isOnline).toBe(true)
    expect(events).toEqual([])
  })

  it('removes active subscriptions and global symbol on test uninstall', async () => {
    installNitroOnlineManager()
    const manager = getInstalledNitroOnlineManagerForTests()
    if (!manager) throw new Error('manager missing')
    manager.setup()
    await vi.waitFor(() => {
      expect(networkInfoMock.listeners.size).toBe(1)
    })

    uninstallNitroOnlineManagerForTests()
    expect(networkInfoMock.listeners.size).toBe(0)
    expect(getInstalledNitroOnlineManagerForTests()).toBeUndefined()
    expect(Reflect.get(globalThis, kOnlineManager)).toBeUndefined()
  })
})
