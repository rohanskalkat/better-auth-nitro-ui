import type { BetterAuthClientPlugin, ClientStore } from '@better-auth/core'
import type { ResponseContext } from '@better-fetch/fetch'
import {
  registerLastLoginMethodRecorder,
  type SocialSignInCompletion,
} from '../last-login-hook'
import type { MaybePromise, NitroAuthStorage } from '../storage'
import { normalizeCookieName } from '../storage'
import { PACKAGE_VERSION } from '../version'

export interface LastLoginMethodClientConfig {
  /** Storage backend used to persist the last login method. */
  storage: NitroAuthStorage
  /**
   * Prefix for local storage keys (e.g., `"my-app_last_login_method"`).
   * @default "better-auth"
   */
  storagePrefix?: string | undefined
  /**
   * Custom resolve method for determining the last login method from the request URL.
   */
  customResolveMethod?:
    | ((url: string | URL) => MaybePromise<string | undefined | null>)
    | undefined
}

function parsePathname(url: string | URL): string | null {
  try {
    const parsed = new URL(url.toString(), 'http://localhost')
    return parsed.pathname.replace(/\/+$/, '')
  } catch {
    return null
  }
}

function parseBodyObject(body: unknown): object | null {
  if (typeof body === 'string') {
    try {
      const parsed: unknown = JSON.parse(body)
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? parsed
        : null
    } catch {
      return null
    }
  }
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? body
    : null
}

function isErrorRedirect(response: Response): boolean {
  if (response.status < 300 || response.status >= 400) {
    return false
  }
  const location = response.headers.get('location')
  if (!location) {
    return false
  }
  try {
    return new URL(location, 'http://localhost').searchParams.has('error')
  } catch {
    return false
  }
}

function defaultResolveMethod(url: string | URL): string | undefined {
  const pathname = parsePathname(url)
  if (!pathname) {
    return undefined
  }
  const callbackMarker = '/callback/'
  const callbackIndex = pathname.indexOf(callbackMarker)
  if (callbackIndex !== -1) {
    const provider = pathname
      .slice(callbackIndex + callbackMarker.length)
      .split('/')[0]
    return provider || undefined
  }
  if (
    pathname.endsWith('/sign-in/email') ||
    pathname.endsWith('/sign-up/email')
  ) {
    return 'email'
  }
  if (pathname.endsWith('/sign-in/email-otp')) {
    return 'email-otp'
  }
  if (pathname.endsWith('/siwe/verify')) {
    return 'siwe'
  }
  if (pathname.endsWith('/passkey/verify-authentication')) {
    return 'passkey'
  }
  return undefined
}

function extractIdTokenSocialProvider(
  url: string | URL,
  body: unknown,
): string | undefined {
  const pathname = parsePathname(url)
  if (!pathname?.endsWith('/sign-in/social')) {
    return undefined
  }
  const parsed = parseBodyObject(body)
  if (!parsed) {
    return undefined
  }
  const idToken: unknown = Reflect.get(parsed, 'idToken')
  if (idToken === undefined) {
    return undefined
  }
  const provider: unknown = Reflect.get(parsed, 'provider')
  return typeof provider === 'string' && provider.length > 0
    ? provider
    : undefined
}

function defineClientPlugin<Plugin extends BetterAuthClientPlugin>(plugin: Plugin): Plugin {
  return plugin
}

/**
 * Tracks the last successful authentication method in the configured
 * `NitroAuthStorage`, adapted for NitroUI from `@better-auth/expo/plugins`.
 */
export const lastLoginMethodClient = (config: LastLoginMethodClientConfig) => {
  const lastLoginMethodName = normalizeCookieName(
    `${config.storagePrefix || 'better-auth'}_last_login_method`,
  )
  const { storage } = config

  let pending: Promise<unknown> | null = null

  const enqueue = <Result>(operation: () => Promise<Result>): Promise<Result> => {
    const previous = pending ?? Promise.resolve()
    const queued = previous.then(operation, operation)
    pending = queued
    const release = () => {
      if (pending === queued) {
        pending = null
      }
    }
    void queued.then(release, release)
    return queued
  }

  const persistLoginMethod = (method: string): Promise<void> =>
    enqueue(async () => {
      try {
        await storage.setItem(lastLoginMethodName, method)
      } catch {
        // Recording the last login method is best-effort and must not fail auth requests.
      }
    })

  const getLastUsedLoginMethod = (): Promise<string | null> =>
    enqueue(async () => {
      try {
        const value = await storage.getItem(lastLoginMethodName)
        return value && value.length > 0 ? value : null
      } catch {
        return null
      }
    })

  const recordSocialCompletion = async ({
    provider,
    callbackUrl,
  }: SocialSignInCompletion): Promise<void> => {
    try {
      const resolved = config.customResolveMethod
        ? await config.customResolveMethod(callbackUrl)
        : provider
      if (!resolved) {
        return
      }
      await persistLoginMethod(resolved)
    } catch {
      // Recording the last login method is best-effort and must not fail auth requests.
    }
  }

  return defineClientPlugin({
    id: 'last-login-method-nitro',
    version: PACKAGE_VERSION,
    fetchPlugins: [
      {
        id: 'last-login-method-nitro',
        name: 'Last Login Method',
        hooks: {
          onResponse: async (ctx: ResponseContext) => {
            if (
              ctx.response.status < 200 ||
              ctx.response.status >= 400 ||
              isErrorRedirect(ctx.response)
            ) {
              return
            }
            try {
              const lastMethod = config.customResolveMethod
                ? await config.customResolveMethod(ctx.request.url)
                : defaultResolveMethod(ctx.request.url) ??
                  (ctx.response.ok
                    ? extractIdTokenSocialProvider(ctx.request.url, ctx.request.body)
                    : undefined)
              if (!lastMethod) {
                return
              }
              await persistLoginMethod(lastMethod)
            } catch {
              // Recording the last login method is best-effort and must not fail auth requests.
            }
          },
        },
      },
    ],
    getActions(_fetch?: unknown, $store?: ClientStore) {
      if ($store) {
        registerLastLoginMethodRecorder($store, recordSocialCompletion)
      }
      return {
        /**
         * Get the last used login method from storage.
         *
         * @returns The last used login method, or `null` if none is stored.
         */
        getLastUsedLoginMethod,
        /**
         * Clear the last used login method from storage.
         */
        clearLastUsedLoginMethod: (): Promise<void> =>
          enqueue(async () => {
            try {
              if (storage.removeItem) {
                await storage.removeItem(lastLoginMethodName)
              } else {
                await storage.setItem(lastLoginMethodName, '')
              }
            } catch {
              // Best-effort cleanup matching storage degradation guarantees.
            }
          }),
        /**
         * Check if a specific login method was the last used.
         */
        isLastUsedLoginMethod: async (method: string): Promise<boolean> => {
          return (await getLastUsedLoginMethod()) === method
        },
      }
    },
  })
}
