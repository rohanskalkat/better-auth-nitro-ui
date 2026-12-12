/**
 * Deep-link cookie consumption.
 *
 * The server plugin can redirect to trusted custom-scheme deep links carrying
 * a `?cookie=` payload (email magic-link confirmations, SSO callbacks). This
 * module consumes those links through nitro-compat's Linking API — both
 * the cold-start link the OS launched the app with and links delivered while
 * the app is running — and merges their cookies into local storage exactly
 * like the browser-based OAuth return flow does.
 *
 * nitro-compat is an optional dependency: when it is absent the
 * consumption silently does nothing.
 */

import {
  getSetCookie,
  hasBetterAuthCookies,
  hasSessionCookieChanged,
  normalizeScheme,
} from './cookies'
import type { ManagedNitroAuthStorage } from './storage'

interface LinkingLike {
  getInitialURL(): Promise<string | null>
  addEventListener(
    type: 'url',
    listener: (event: { url: string }) => void,
  ): { remove(): void }
}

export interface DeepLinkCookieMergeResult {
  written: boolean
  sessionChanged: boolean
}

const activeSubscriptions = new Map<string, () => void>()
const consumedInitialUrls = new Set<string>()

async function loadLinking(): Promise<LinkingLike | undefined> {
  try {
    const compatModule = await import('nitro-compat')
    return compatModule.Linking
  } catch {
    return undefined
  }
}

/**
 * Merge the cookie payload of a trusted deep link into storage. Reports whether
 * cookies were written and whether session cookie values changed.
 * Exported for tests and internal reuse.
 */
export async function mergeDeepLinkCookie(
  urlString: string,
  nativeScheme: string,
  storage: ManagedNitroAuthStorage,
  cookieName: string,
  cookiePrefix: string | string[] = 'better-auth',
): Promise<DeepLinkCookieMergeResult> {
  const normalizedScheme = normalizeScheme(nativeScheme)
  if (!normalizedScheme) {
    return { written: false, sessionChanged: false }
  }
  let url: URL
  try {
    url = new URL(urlString)
  } catch {
    return { written: false, sessionChanged: false }
  }
  // The scheme check is the trust boundary: only links in the application's
  // own scheme may write cookies.
  if (url.protocol !== `${normalizedScheme}:`) {
    return { written: false, sessionChanged: false }
  }
  const cookie = url.searchParams.get('cookie')
  if (!cookie || !hasBetterAuthCookies(cookie, cookiePrefix)) {
    return { written: false, sessionChanged: false }
  }
  const written = await storage.updateItem(cookieName, (currentValue) =>
    getSetCookie(cookie, currentValue ?? undefined),
  )
  if (!written) {
    return { written: false, sessionChanged: false }
  }
  return {
    written: true,
    sessionChanged: hasSessionCookieChanged(written.previousValue, written.value),
  }
}

/**
 * Consume the cold-start deep link once and subscribe to warm links. Returns a
 * cleanup callback that unregisters the listener and cancels pending setup.
 */
export function installDeepLinkConsumption(options: {
  nativeScheme: string
  storage: ManagedNitroAuthStorage
  cookieName: string
  cookiePrefix?: string | string[] | undefined
  notify: () => void
}): () => void {
  const normalizedScheme = normalizeScheme(options.nativeScheme)
  if (!normalizedScheme) {
    return () => {}
  }

  const { cookieName, cookiePrefix = 'better-auth', notify, storage } = options
  const subscriptionKey = `${normalizedScheme}\0${cookieName}`
  activeSubscriptions.get(subscriptionKey)?.()

  let disposed = false
  let subscription: { remove(): void } | undefined

  const cleanup = () => {
    if (disposed) {
      return
    }
    disposed = true
    subscription?.remove()
    subscription = undefined
    if (activeSubscriptions.get(subscriptionKey) === cleanup) {
      activeSubscriptions.delete(subscriptionKey)
    }
  }
  activeSubscriptions.set(subscriptionKey, cleanup)

  const consume = async (url: string) => {
    try {
      const result = await mergeDeepLinkCookie(
        url,
        normalizedScheme,
        storage,
        cookieName,
        cookiePrefix,
      )
      if (result.sessionChanged && !disposed) {
        notify()
      }
    } catch {
      // Deep-link consumption is best-effort; a failure must never break the client.
    }
  }

  void (async () => {
    try {
      const linking = await loadLinking()
      if (!linking || disposed) {
        return
      }
      subscription = linking.addEventListener('url', ({ url }) => {
        void consume(url)
      })
      const initialUrl = await linking.getInitialURL()
      if (disposed || !initialUrl) {
        return
      }
      const initialKey = `${normalizedScheme}\0${initialUrl}`
      if (consumedInitialUrls.has(initialKey)) {
        return
      }
      consumedInitialUrls.add(initialKey)
      await consume(initialUrl)
    } catch {
      // Deep-link setup is best-effort when Linking rejects or is unavailable.
    }
  })()

  return cleanup
}

/** Test hook: remove active deep-link subscriptions and clear cold-start tracking. */
export function resetDeepLinkConsumptionForTests(): void {
  for (const cleanup of [...activeSubscriptions.values()]) {
    cleanup()
  }
  activeSubscriptions.clear()
  consumedInitialUrls.clear()
}
