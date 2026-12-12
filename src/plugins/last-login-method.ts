import type { BetterAuthClientPlugin } from '@better-auth/core'
import type { ResponseContext } from '@better-fetch/fetch'
import type { MaybePromise, NitroAuthStorage } from '../storage'
import { normalizeCookieName } from '../storage'
import { PACKAGE_VERSION } from '../version'

const LAST_LOGIN_PATHS = [
  '/callback/',
  '/sign-in/email',
  '/sign-up/email',
] as const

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

function defaultResolveMethod(url: string | URL): string | undefined {
  const parsed = new URL(url.toString(), 'http://localhost')
  const pathname = parsed.pathname.replace(/\/+$/, '')
  if (LAST_LOGIN_PATHS.some((segment) => pathname.includes(segment))) {
    return pathname.split('/').pop()
  }
  if (pathname.includes('siwe')) {
    return 'siwe'
  }
  if (pathname.includes('/passkey/verify-authentication')) {
    return 'passkey'
  }
  return undefined
}

function defineClientPlugin<Plugin extends BetterAuthClientPlugin>(plugin: Plugin): Plugin {
  return plugin
}

/**
 * Tracks the last successful authentication method in the configured
 * `NitroAuthStorage`, adapted for NitroUI from `@better-auth/expo/plugins`.
 */
export const lastLoginMethodClient = (config: LastLoginMethodClientConfig) => {
  const resolveMethod = config.customResolveMethod ?? defaultResolveMethod
  const lastLoginMethodName = normalizeCookieName(
    `${config.storagePrefix || 'better-auth'}_last_login_method`,
  )
  const { storage } = config

  const getLastUsedLoginMethod = async (): Promise<string | null> => {
    try {
      const value = await storage.getItem(lastLoginMethodName)
      return value && value.length > 0 ? value : null
    } catch {
      return null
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
            if (!ctx.response.ok) {
              return
            }
            const lastMethod = await resolveMethod(ctx.request.url)
            if (!lastMethod) {
              return
            }
            try {
              await storage.setItem(lastLoginMethodName, lastMethod)
            } catch {
              // Recording the last login method is best-effort and must not fail auth requests.
            }
          },
        },
      },
    ],
    getActions() {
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
        clearLastUsedLoginMethod: async (): Promise<void> => {
          try {
            if (storage.removeItem) {
              await storage.removeItem(lastLoginMethodName)
            } else {
              await storage.setItem(lastLoginMethodName, '')
            }
          } catch {
            // Best-effort cleanup matching storage degradation guarantees.
          }
        },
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
