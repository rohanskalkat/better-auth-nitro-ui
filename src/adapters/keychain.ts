import {
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from 'nitro-keychain'
import type { NitroAuthStorage } from '../storage'

export interface KeychainStorageAdapterOptions {
  [key: string]: unknown

  /**
   * Prefix used when translating Better Auth storage keys into keychain
   * service names.
   * @default 'better-auth-nitro-ui'
   */
  servicePrefix?: string
  /**
   * Keychain entries are credential-oriented, so a fixed non-empty username is
   * stored alongside the Better Auth value.
   * @default 'better-auth'
   */
  username?: string
}

function toServiceName(prefix: string, key: string) {
  return `${prefix}.${encodeURIComponent(key)}`
}

/**
 * Adapts nitro-keychain's credential API to Better Auth's string storage
 * contract. Better Auth values are stored as credential passwords. Empty
 * values delete their credential because neither iOS Keychain nor Android
 * Keystore can persist an empty password.
 */
export function createKeychainStorage(
  options: KeychainStorageAdapterOptions = {},
): NitroAuthStorage {
  const { servicePrefix = 'better-auth-nitro-ui', username = 'better-auth', ...keychainOptions } = options
  const serviceFor = (key: string) =>
    toServiceName(servicePrefix, key)

  return {
    async getItem(key) {
      const credentials = await getGenericPassword({
        ...keychainOptions,
        service: serviceFor(key),
      })
      if (!credentials || credentials.username !== username) return null
      return credentials.password
    },
    async setItem(key, value) {
      const service = serviceFor(key)
      if (value === '') {
        await resetGenericPassword({ ...keychainOptions, service })
        return
      }
      const result = await setGenericPassword(username, value, {
        ...keychainOptions,
        service,
      })
      if (!result) {
        throw new Error(`Unable to persist keychain value for "${service}"`)
      }
    },
    async removeItem(key) {
      await resetGenericPassword({
        ...keychainOptions,
        service: serviceFor(key),
      })
    },
  }
}
