/**
 * Session refetch support for foregrounding and connectivity changes.
 *
 * Better Auth core resolves focus and online managers through well-known
 * global symbol keys and subscribes to them when the client initializes. In
 * NitroUI there is no document visibility or navigator connectivity, so the
 * default managers never fire. This module replaces the focus manager with
 * one backed by nitro-compat's AppState, so sessions refetch when the app
 * returns to the foreground, and the online manager with one backed by
 * nitro-network-info's connectivity listener, so sessions refetch when
 * network connectivity is restored — mirroring @better-auth/expo's
 * expo-network wiring.
 *
 * nitro-compat and nitro-network-info are optional dependencies: the bindings
 * are lazy dynamic imports, and when a package is absent its manager simply
 * never fires (and the online manager stays online).
 */

type FocusListener = (focused: boolean) => void

export interface FocusManagerShape {
  setFocused(focused: boolean): void
  subscribe(listener: FocusListener): () => void
  setup(): () => void
}

interface AppStateLike {
  readonly currentState?: string | null | undefined
  addEventListener(
    type: 'change',
    listener: (state: string) => void,
  ): { remove(): void }
}

const kFocusManager = Symbol.for('better-auth:focus-manager')

class NitroFocusManager implements FocusManagerShape {
  private listeners = new Set<FocusListener>()
  private foregrounded = true
  private activeSetups = 0
  private generation = 0
  private subscription: { remove(): void } | undefined

  subscribe(listener: FocusListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  setFocused(focused: boolean): void {
    for (const listener of this.listeners) {
      listener(focused)
    }
  }

  setup(): () => void {
    this.activeSetups += 1
    if (this.activeSetups === 1) {
      const expectedGeneration = ++this.generation
      void this.bindAppState(expectedGeneration)
    }
    let cleanedUp = false
    return () => {
      if (cleanedUp) {
        return
      }
      cleanedUp = true
      this.activeSetups = Math.max(0, this.activeSetups - 1)
      if (this.activeSetups === 0) {
        this.teardownSubscription()
      }
    }
  }

  dispose(): void {
    this.activeSetups = 0
    this.teardownSubscription()
    this.listeners.clear()
  }

  private teardownSubscription(): void {
    this.generation += 1
    this.subscription?.remove()
    this.subscription = undefined
  }

  private async bindAppState(expectedGeneration: number): Promise<void> {
    try {
      const compatModule = await import('nitro-compat')
      if (this.generation !== expectedGeneration || this.activeSetups === 0) {
        return
      }
      const appState: AppStateLike | undefined = compatModule.AppState
      if (!appState) {
        return
      }
      const initialState = appState.currentState
      this.foregrounded = initialState == null ? true : initialState === 'active'
      this.subscription = appState.addEventListener('change', (state) => {
        // Only transitions into the foreground fire. Better Auth's session
        // refresh ignores the boolean and treats every focus event as a
        // refetch trigger, so emitting unfocused events would consume the
        // five second rate-limit window while backgrounding and suppress
        // the foreground refetch that matters.
        if (state === 'active' && !this.foregrounded) {
          this.foregrounded = true
          this.setFocused(true)
        } else if (state !== 'active') {
          this.foregrounded = false
        }
      })
    } catch {
      // nitro-compat is not installed or AppState is unavailable in this runtime;
      // foreground refetch is unavailable and the manager stays quiet.
    }
  }
}

let installed: NitroFocusManager | undefined

/**
 * Install the AppState-backed focus manager over Better Auth's default.
 * Idempotent; safe to call whenever a client is created.
 */
export function installNitroFocusManager(): void {
  if (installed) {
    return
  }
  installed = new NitroFocusManager()
  Reflect.set(globalThis, kFocusManager, installed)
}

/** Test hook: inspect the active focus manager instance. */
export function getInstalledNitroFocusManagerForTests(): FocusManagerShape | undefined {
  return installed
}

/** Test hook: restore the uninstalled state. */
export function uninstallNitroFocusManagerForTests(): void {
  installed?.dispose()
  Reflect.deleteProperty(globalThis, kFocusManager)
  installed = undefined
}

type OnlineListener = (online: boolean) => void

export interface OnlineManagerShape {
  isOnline: boolean
  setOnline(online: boolean): void
  subscribe(listener: OnlineListener): () => void
  setup(): () => void
}

const kOnlineManager = Symbol.for('better-auth:online-manager')

class NitroOnlineManager implements OnlineManagerShape {
  isOnline = true
  private listeners = new Set<OnlineListener>()
  private activeSetups = 0
  private generation = 0
  private subscription: { remove(): void } | undefined

  subscribe(listener: OnlineListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  setOnline(online: boolean): void {
    // Better Auth refetches on every online event; suppress repeats so
    // unchanged emissions (the initial state delivery on registration and
    // online transport handoffs like Wi-Fi <-> cellular) do not consume the
    // refetch rate-limit window.
    if (this.isOnline === online) {
      return
    }
    this.isOnline = online
    for (const listener of this.listeners) {
      listener(online)
    }
  }

  setup(): () => void {
    this.activeSetups += 1
    if (this.activeSetups === 1) {
      const expectedGeneration = ++this.generation
      void this.bindNetworkState(expectedGeneration)
    }
    let cleanedUp = false
    return () => {
      if (cleanedUp) {
        return
      }
      cleanedUp = true
      this.activeSetups = Math.max(0, this.activeSetups - 1)
      if (this.activeSetups === 0) {
        this.teardownSubscription()
      }
    }
  }

  dispose(): void {
    this.activeSetups = 0
    this.teardownSubscription()
    this.listeners.clear()
    this.isOnline = true
  }

  private teardownSubscription(): void {
    this.generation += 1
    this.subscription?.remove()
    this.subscription = undefined
  }

  private async bindNetworkState(expectedGeneration: number): Promise<void> {
    try {
      const networkModule = await import('nitro-network-info')
      if (this.generation !== expectedGeneration || this.activeSetups === 0) {
        return
      }
      this.subscription = networkModule.addNetworkStateListener((state) => {
        // Upstream @better-auth/expo treats isInternetReachable (not
        // isConnected) as the online signal.
        this.setOnline(state.isInternetReachable === true)
      })
    } catch {
      // nitro-network-info is not installed or network state is unavailable in
      // this runtime. Matching upstream expo, restore online so offline state
      // from a previous session does not gate refetches forever; this is a
      // no-op when isOnline is already true.
      if (this.generation === expectedGeneration && this.activeSetups > 0) {
        this.setOnline(true)
      }
    }
  }
}

let installedOnline: NitroOnlineManager | undefined

/**
 * Install the nitro-network-info-backed online manager over Better Auth's
 * default. Idempotent; safe to call whenever a client is created.
 */
export function installNitroOnlineManager(): void {
  if (installedOnline) {
    return
  }
  installedOnline = new NitroOnlineManager()
  Reflect.set(globalThis, kOnlineManager, installedOnline)
}

/** Test hook: inspect the active online manager instance. */
export function getInstalledNitroOnlineManagerForTests(): OnlineManagerShape | undefined {
  return installedOnline
}

/** Test hook: restore the uninstalled state. */
export function uninstallNitroOnlineManagerForTests(): void {
  installedOnline?.dispose()
  Reflect.deleteProperty(globalThis, kOnlineManager)
  installedOnline = undefined
}
