export interface AuthSessionOpenOptions {
  [key: string]: unknown
}

export interface WebBrowserAuthSessionResult {
  type: string
  url?: string
}

export declare function openAuthSessionAsync(
  url: string,
  returnUrl: string,
  options?: AuthSessionOpenOptions,
): Promise<WebBrowserAuthSessionResult>
