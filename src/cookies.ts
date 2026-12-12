import {
  parseSetCookieHeader,
  SECURE_COOKIE_PREFIX,
  stripSecureCookiePrefix,
} from 'better-auth/cookies/utils'

const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*$/

export interface StoredCookie {
  value: string
  expires: string | null
}

/**
 * Normalize a custom URL scheme name and reject invalid formats such as
 * `"myapp://"` or empty strings.
 */
export function normalizeScheme(scheme: string): string | null {
  const normalized = scheme.trim().toLowerCase()
  return SCHEME_PATTERN.test(normalized) ? normalized : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseStoredCookieEntry(value: unknown): StoredCookie | null {
  if (!isRecord(value)) return null
  const entryValue = value['value']
  const entryExpires = value['expires']
  if (typeof entryValue !== 'string') return null
  if (
    entryExpires !== undefined &&
    entryExpires !== null &&
    typeof entryExpires !== 'string'
  ) {
    return null
  }
  return {
    value: entryValue,
    expires: typeof entryExpires === 'string' ? entryExpires : null,
  }
}

function parseStoredCookies(
  value: string | null | undefined,
): Record<string, StoredCookie> | null {
  if (value == null) return null
  try {
    const parsed: unknown = JSON.parse(value)
    if (!isRecord(parsed)) return null
    const cookies: Record<string, StoredCookie> = {}
    for (const [key, entry] of Object.entries(parsed)) {
      const parsedEntry = parseStoredCookieEntry(entry)
      if (parsedEntry) {
        cookies[key] = parsedEntry
      }
    }
    return cookies
  } catch {
    return null
  }
}

export function getSetCookie(header: string, prevCookie?: string | undefined) {
  const parsed = parseSetCookieHeader(header)
  const toSetCookie = parseStoredCookies(prevCookie) ?? {}
  parsed.forEach((cookie, key) => {
    const expiresAt = cookie['expires']
    const maxAge = cookie['max-age']
    if (maxAge !== undefined && Number(maxAge) <= 0) {
      delete toSetCookie[key]
      return
    }
    const expires = maxAge
      ? new Date(Date.now() + Number(maxAge) * 1000)
      : expiresAt
        ? new Date(String(expiresAt))
        : null
    const validExpires = expires && !Number.isNaN(expires.getTime())
    if (validExpires && expires.getTime() <= Date.now()) {
      delete toSetCookie[key]
      return
    }
    toSetCookie[key] = {
      value: cookie['value'],
      expires: validExpires ? expires.toISOString() : null,
    }
  })
  return JSON.stringify(toSetCookie)
}

export function getCookie(cookie: string | null) {
  const parsed = parseStoredCookies(cookie) ?? {}
  const toSend = Object.entries(parsed).reduce((acc, [key, value]) => {
    if (value.expires && new Date(value.expires) < new Date()) {
      return acc
    }
    const encoded = `${key}=${encodeURIComponent(value.value)}`
    return acc ? `${acc}; ${encoded}` : encoded
  }, '')
  return toSend
}

export function getOAuthStateValue(
  cookieJson: string | null,
  cookiePrefix: string | string[],
): string | null {
  const parsed = parseStoredCookies(cookieJson)
  if (!parsed) return null

  const prefixes = Array.isArray(cookiePrefix) ? cookiePrefix : [cookiePrefix]

  for (const prefix of prefixes) {
    // cookie strategy uses: <prefix>.oauth_state
    const candidates = [
      `${SECURE_COOKIE_PREFIX}${prefix}.oauth_state`,
      `${prefix}.oauth_state`,
    ]

    for (const name of candidates) {
      const entry = parsed[name]
      if (!entry?.value) continue
      if (entry.expires && new Date(entry.expires) < new Date()) continue
      return entry.value
    }
  }

  return null
}

/**
 * Compare if session cookies have actually changed by comparing their values.
 * Ignores expiry timestamps that naturally change on each request.
 */
export function hasSessionCookieChanged(
  prevCookie: string | null,
  newCookie: string,
): boolean {
  if (!prevCookie) return true

  const prev = parseStoredCookies(prevCookie)
  const next = parseStoredCookies(newCookie)
  if (!prev || !next) {
    // If parsing fails, assume cookie changed
    return true
  }

  // Get all session-related cookie keys (session_token, session_data)
  const sessionKeys = new Set<string>()
  for (const key of Object.keys(prev)) {
    if (key.includes('session_token') || key.includes('session_data')) {
      sessionKeys.add(key)
    }
  }
  for (const key of Object.keys(next)) {
    if (key.includes('session_token') || key.includes('session_data')) {
      sessionKeys.add(key)
    }
  }

  // Compare the values of session cookies (ignore expires timestamps)
  for (const key of sessionKeys) {
    const prevValue = prev[key]?.value
    const nextValue = next[key]?.value
    if (prevValue !== nextValue) {
      return true
    }
  }

  return false
}

/**
 * Check if the Set-Cookie header contains better-auth cookies.
 * This prevents infinite refetching when non-better-auth cookies (like third-party cookies) change.
 *
 * Supports multiple cookie naming patterns:
 * - Default: "better-auth.session_token", "better-auth-passkey", "__Secure-better-auth.session_token"
 * - Custom prefix: "myapp.session_token", "myapp-passkey", "__Secure-myapp.session_token"
 * - Custom full names: "my_custom_session_token", "custom_session_data"
 * - No prefix (cookiePrefix=""): matches any cookie with known suffixes
 * - Multiple prefixes: ["better-auth", "my-app"] matches cookies starting with any of the prefixes
 *
 * @param setCookieHeader - The Set-Cookie header value
 * @param cookiePrefix - The cookie prefix(es) to check for. Can be a string, array of strings, or empty string.
 * @returns true if the header contains better-auth cookies, false otherwise
 */
export function hasBetterAuthCookies(
  setCookieHeader: string,
  cookiePrefix: string | string[],
): boolean {
  const cookies = parseSetCookieHeader(setCookieHeader)
  const cookieSuffixes = ['session_token', 'session_data']
  const prefixes = Array.isArray(cookiePrefix) ? cookiePrefix : [cookiePrefix]

  // Check if any cookie is a better-auth cookie
  for (const name of cookies.keys()) {
    // Remove __Secure- prefix if present for comparison
    const nameWithoutSecure = stripSecureCookiePrefix(name)

    // Check against all provided prefixes
    for (const prefix of prefixes) {
      if (prefix) {
        // When prefix is provided, check if cookie starts with the prefix
        // This matches all better-auth cookies including session cookies, passkey cookies, etc.
        if (nameWithoutSecure.startsWith(prefix)) {
          return true
        }
      } else {
        // When prefix is empty, check for common better-auth cookie patterns
        for (const suffix of cookieSuffixes) {
          if (nameWithoutSecure.endsWith(suffix)) {
            return true
          }
        }
      }
    }
  }
  return false
}
