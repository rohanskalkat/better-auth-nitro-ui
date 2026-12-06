export interface KeychainStorageOptions {
  service?: string
  [key: string]: unknown
}

export interface KeychainResult {
  service: string
  storage?: string
}

export interface KeychainCredentials {
  service: string
  username: string
  password: string
  storage?: string
}

export declare function setGenericPassword(
  username: string,
  password: string,
  options?: KeychainStorageOptions,
): Promise<false | KeychainResult>
export declare function getGenericPassword(
  options?: KeychainStorageOptions,
): Promise<false | KeychainCredentials>
export declare function resetGenericPassword(
  options?: KeychainStorageOptions,
): Promise<boolean>
