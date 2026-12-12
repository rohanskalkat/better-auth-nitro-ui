import {
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from 'nitro-keychain'
import type { NitroAuthStorage } from '../storage'

export type KeychainAccessible =
  | 'AccessibleWhenUnlocked'
  | 'AccessibleAfterFirstUnlock'
  | 'AccessibleAlways'
  | 'AccessibleWhenPasscodeSetThisDeviceOnly'
  | 'AccessibleWhenUnlockedThisDeviceOnly'
  | 'AccessibleAfterFirstUnlockThisDeviceOnly'

export type KeychainAccessControl =
  | 'UserPresence'
  | 'BiometryAny'
  | 'BiometryCurrentSet'
  | 'DevicePasscode'
  | 'ApplicationPassword'
  | 'BiometryAnyOrDevicePasscode'
  | 'BiometryCurrentSetOrDevicePasscode'

export type KeychainAuthenticationType =
  | 'AuthenticationWithBiometricsDevicePasscode'
  | 'AuthenticationWithBiometrics'

export type KeychainSecurityLevel =
  | 'SECURE_SOFTWARE'
  | 'SECURE_HARDWARE'
  | 'ANY'

export type KeychainStorageType =
  | 'KeystoreAESCBC'
  | 'KeystoreAESGCM_NoAuth'
  | 'KeystoreAESGCM'
  | 'KeystoreRSAECB'

export interface KeychainAuthenticationPrompt {
  title?: string
  subtitle?: string
  description?: string
  cancel?: string
}

export interface KeychainStorageAdapterOptions {
  /** When the keychain item is accessible (iOS). */
  accessible?: KeychainAccessible
  /** Access control policy required before reading the item. */
  accessControl?: KeychainAccessControl
  /** Authentication type used for access-control policy checks. */
  authenticationType?: KeychainAuthenticationType
  /** Authentication prompt configuration. */
  authenticationPrompt?: KeychainAuthenticationPrompt
  /** Keychain access group for shared items (iOS). */
  accessGroup?: string
  /** Whether to synchronize items to iCloud (iOS). */
  cloudSync?: boolean
  /** Minimum required Keystore security level (Android). */
  securityLevel?: KeychainSecurityLevel
  /** Explicit cryptographic storage implementation (Android). */
  storage?: KeychainStorageType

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
 *
 * Note: `nitro-keychain@0.1.0` does not currently persist or read items
 * reliably on macOS because it writes with `kSecUseDataProtectionKeychain: true`
 * while omitting it on read/delete queries. Prefer another `NitroAuthStorage`
 * (such as `nitro-mmkv`) on macOS for now.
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
