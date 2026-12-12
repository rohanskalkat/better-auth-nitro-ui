import './shim'
import type {
	BetterAuthClientPlugin,
	ClientFetchOption,
	ClientStore,
} from "@better-auth/core";
import type { Session, User } from "@better-auth/core/db";
import {
	parseSetCookieHeader,
	SECURE_COOKIE_PREFIX,
	stripSecureCookiePrefix,
} from "better-auth/cookies/utils";
import { installDeepLinkConsumption } from "./deep-links";
import { installNitroFocusManager } from "./session-refresh";
import type { NitroAuthStorage } from "./storage";
import { createManagedStorage } from "./storage";
import { PACKAGE_VERSION } from "./version";

export type { NitroAuthStorage } from "./storage";
export { createManagedStorage, normalizeCookieName } from "./storage";

export interface NitroClientOptions {
	scheme: string;
	storage: NitroAuthStorage;
	/**
	 * Prefix for local storage keys (e.g., "my-app_cookie", "my-app_session_data")
	 * @default "better-auth"
	 */
	storagePrefix?: string | undefined;
	/**
	 * Prefix(es) for server cookie names to filter (e.g., "better-auth.session_token")
	 * This is used to identify which cookies belong to better-auth to prevent
	 * infinite refetching when third-party cookies are set.
	 * Can be a single string or an array of strings to match multiple prefixes.
	 * @default "better-auth"
	 * @example "better-auth"
	 * @example ["better-auth", "my-app"]
	 */
	cookiePrefix?: string | string[] | undefined;
	disableCache?: boolean | undefined;
	/**
	 * Use Expo-compatible wire names (`expo-origin` and `/expo-authorization-proxy`)
	 * instead of the default Nitro names. Must match the server plugin setting.
	 * @default false
	 */
	expoCompatibility?: boolean | undefined;
	/**
	 * Options to customize the Nitro web browser behavior when opening authentication
	 * sessions. These are passed directly to `nitro-web-browser`'s
	 * `openAuthSessionAsync`.
	 *
	 * For example, on iOS and macOS you can use `{ preferEphemeralSession: true }` to prevent
	 * the authentication session from sharing cookies with the user's default
	 * browser session:
	 *
	 * ```ts
	 * const client = createAuthClient({
	 *   plugins: [
	 *     nitroClient({
	 *       scheme: 'myapp',
	 *       storage,
	 *       webBrowserOptions: {
	 *         preferEphemeralSession: true,
	 *       },
	 *     }),
	 *   ],
	 * })
	 * ```
	 */
	webBrowserOptions?: NitroWebBrowserOptions | undefined;
}

export type NitroWebBrowserPresentationStyle =
	| "fullScreen"
	| "pageSheet"
	| "formSheet"
	| "currentContext"
	| "overFullScreen"
	| "overCurrentContext"
	| "popover"
	| "automatic";

/**
 * Options passed through to nitro-web-browser's openAuthSessionAsync.
 */
export interface NitroWebBrowserOptions {
	toolbarColor?: string | undefined;
	browserPackage?: string | undefined;
	enableBarCollapsing?: boolean | undefined;
	secondaryToolbarColor?: string | undefined;
	showTitle?: boolean | undefined;
	enableDefaultShareMenuItem?: boolean | undefined;
	showInRecents?: boolean | undefined;
	createTask?: boolean | undefined;
	useProxyActivity?: boolean | undefined;
	controlsColor?: string | undefined;
	dismissButtonStyle?: "done" | "close" | "cancel" | undefined;
	readerMode?: boolean | undefined;
	presentationStyle?: NitroWebBrowserPresentationStyle | undefined;
	windowName?: string | undefined;
	windowFeatures?: string | Record<string, number | boolean | string> | undefined;
	additionalHeaderFields?: Record<string, string> | undefined;
	preferEphemeralSession?: boolean | undefined;
	preferUniversalLinks?: boolean | undefined;
}

export interface NitroAuthSessionResult {
	type: string;
	url?: string | undefined;
}

type NitroWebBrowserModule = {
	openAuthSessionAsync: (
		url: string,
		returnUrl: string,
		options?: NitroWebBrowserOptions,
	) => Promise<NitroAuthSessionResult>;
	dismissAuthSession?: (() => void) | undefined;
};

async function loadWebBrowser(): Promise<NitroWebBrowserModule> {
	let moduleValue: unknown;
	try {
		moduleValue = await import("nitro-web-browser");
	} catch (error) {
		throw new Error(
			'"nitro-web-browser" is not installed as a dependency!',
			{ cause: error },
		);
	}
	if (
		typeof moduleValue !== "object" ||
		moduleValue === null ||
		!("openAuthSessionAsync" in moduleValue) ||
		typeof moduleValue.openAuthSessionAsync !== "function"
	) {
		throw new Error('"nitro-web-browser" does not provide openAuthSessionAsync');
	}
	return moduleValue as NitroWebBrowserModule;
}

type RequestLike = {
	url: string;
	method?: string | undefined;
	headers?: ConstructorParameters<typeof Headers>[0] | undefined;
	body?: unknown;
	credentials?: string | undefined;
};

class NitroRequest {
	readonly url: string;
	readonly method: string;
	readonly headers: Headers;
	readonly body: unknown;
	readonly credentials: string;

	constructor(input: string | URL | RequestLike, init: Partial<RequestLike> = {}) {
		const isRequestLike = typeof input === "object" && !(input instanceof URL);
		this.url = String(isRequestLike ? input.url : input);
		this.method = init.method ?? (isRequestLike ? input.method : undefined) ?? "GET";
		this.headers = new Headers(
			init.headers ?? (isRequestLike ? input.headers : undefined),
		);
		this.body = init.body ?? (isRequestLike ? input.body : undefined) ?? null;
		this.credentials =
			init.credentials ??
			(isRequestLike ? input.credentials : undefined) ??
			"same-origin";
	}

	clone() {
		return new NitroRequest(this);
	}
}

/**
 * NitroUI installs fetch and Headers but does not yet install the Request
 * constructor. Better Auth only needs a small client-side subset, so install a
 * conservative polyfill when the runtime does not provide one.
 */
export function installNitroFetchPolyfill() {
	if (typeof globalThis.Request === "undefined") {
		Object.defineProperty(globalThis, "Request", {
			value: NitroRequest,
			configurable: true,
			writable: true,
		});
	}
}

function safeJSONParse<T>(value: string | null | undefined): T | null {
	try {
		if (value == null) return null;
		return JSON.parse(value) as T;
	} catch {
		return null;
	}
}

interface StoredCookie {
	value: string;
	expires: string | null;
}

function defineNitroClientPlugin<Plugin extends BetterAuthClientPlugin>(
	plugin: Plugin,
): Plugin {
	return plugin;
}

export function getSetCookie(header: string, prevCookie?: string | undefined) {
	const parsed = parseSetCookieHeader(header);
	const toSetCookie =
		safeJSONParse<Record<string, StoredCookie>>(prevCookie) ?? {};
	parsed.forEach((cookie, key) => {
		const expiresAt = cookie["expires"];
		const maxAge = cookie["max-age"];
		if (maxAge !== undefined && Number(maxAge) <= 0) {
			delete toSetCookie[key];
			return;
		}
		const expires = maxAge
			? new Date(Date.now() + Number(maxAge) * 1000)
			: expiresAt
				? new Date(String(expiresAt))
				: null;
		const validExpires = expires && !Number.isNaN(expires.getTime());
		if (validExpires && expires.getTime() <= Date.now()) {
			delete toSetCookie[key];
			return;
		}
		toSetCookie[key] = {
			value: cookie["value"],
			expires: validExpires ? expires.toISOString() : null,
		};
	});
	return JSON.stringify(toSetCookie);
}

export function getCookie(cookie: string | null) {
	const parsed = safeJSONParse<Record<string, StoredCookie>>(cookie) ?? {};
	const toSend = Object.entries(parsed).reduce((acc, [key, value]) => {
		if (value.expires && new Date(value.expires) < new Date()) {
			return acc;
		}
		const encoded = `${key}=${encodeURIComponent(value.value)}`;
		return acc ? `${acc}; ${encoded}` : encoded;
	}, "");
	return toSend;
}

function getOAuthStateValue(
	cookieJson: string | null,
	cookiePrefix: string | string[],
): string | null {
	if (!cookieJson) return null;

	const parsed = safeJSONParse<Record<string, StoredCookie>>(cookieJson);
	if (!parsed) return null;

	const prefixes = Array.isArray(cookiePrefix) ? cookiePrefix : [cookiePrefix];

	for (const prefix of prefixes) {
		// cookie strategy uses: <prefix>.oauth_state
		const candidates = [
			`${SECURE_COOKIE_PREFIX}${prefix}.oauth_state`,
			`${prefix}.oauth_state`,
		];

		for (const name of candidates) {
			const entry = parsed?.[name];
			if (!entry?.value) continue;
			if (entry.expires && new Date(entry.expires) < new Date()) continue;
			return entry.value;
		}
	}

	return null;
}

/**
 * Compare if session cookies have actually changed by comparing their values.
 * Ignores expiry timestamps that naturally change on each request.
 *
 * @param prevCookie - Previous cookie JSON string
 * @param newCookie - New cookie JSON string
 * @returns true if session cookies have changed, false otherwise
 */
function hasSessionCookieChanged(
	prevCookie: string | null,
	newCookie: string,
): boolean {
	if (!prevCookie) return true;

	try {
		const prev = JSON.parse(prevCookie) as Record<string, StoredCookie>;
		const next = JSON.parse(newCookie) as Record<string, StoredCookie>;

		// Get all session-related cookie keys (session_token, session_data)
		const sessionKeys = new Set<string>();
		Object.keys(prev).forEach((key) => {
			if (key.includes("session_token") || key.includes("session_data")) {
				sessionKeys.add(key);
			}
		});
		Object.keys(next).forEach((key) => {
			if (key.includes("session_token") || key.includes("session_data")) {
				sessionKeys.add(key);
			}
		});

		// Compare the values of session cookies (ignore expires timestamps)
		for (const key of sessionKeys) {
			const prevValue = prev[key]?.value;
			const nextValue = next[key]?.value;
			if (prevValue !== nextValue) {
				return true;
			}
		}

		return false;
	} catch {
		// If parsing fails, assume cookie changed
		return true;
	}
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
	const cookies = parseSetCookieHeader(setCookieHeader);
	const cookieSuffixes = ["session_token", "session_data"];
	const prefixes = Array.isArray(cookiePrefix) ? cookiePrefix : [cookiePrefix];

	// Check if any cookie is a better-auth cookie
	for (const name of cookies.keys()) {
		// Remove __Secure- prefix if present for comparison
		const nameWithoutSecure = stripSecureCookiePrefix(name);

		// Check against all provided prefixes
		for (const prefix of prefixes) {
			if (prefix) {
				// When prefix is provided, check if cookie starts with the prefix
				// This matches all better-auth cookies including session cookies, passkey cookies, etc.
				if (nameWithoutSecure.startsWith(prefix)) {
					return true;
				}
			} else {
				// When prefix is empty, check for common better-auth cookie patterns
				for (const suffix of cookieSuffixes) {
					if (nameWithoutSecure.endsWith(suffix)) {
						return true;
					}
				}
			}
		}
	}
	return false;
}

function createURL(path: string, scheme: string) {
	const normalizedPath = path.replace(/^\/+/, "");
	return normalizedPath ? `${scheme}:///${normalizedPath}` : `${scheme}://`;
}

function getOrigin(scheme: string) {
	return createURL("", scheme);
}

export const nitroClient = (opts: NitroClientOptions) => {
	installNitroFetchPolyfill();
	installNitroFocusManager();
	let store: ClientStore | null = null;
	const storagePrefix = opts?.storagePrefix || "better-auth";
	const cookieName = `${storagePrefix}_cookie`;
	const localCacheName = `${storagePrefix}_session_data`;
	const storage = createManagedStorage(opts.storage);
	const cookiePrefix = opts?.cookiePrefix ?? "better-auth";
	const expoCompatibility = opts?.expoCompatibility ?? false;
	const nativeOriginHeader = expoCompatibility ? "expo-origin" : "nitro-origin";
	const authorizationProxyPath = expoCompatibility
		? "/expo-authorization-proxy"
		: "/nitro-authorization-proxy";
	let sessionCacheHydration: Promise<void> | undefined;
	const restoreSessionCache = async () => {
		if (opts?.disableCache) {
			return;
		}

		const sessionAtom = store?.atoms.session;
		if (!sessionAtom) {
			return;
		}
		const initialSessionState = sessionAtom.get();
		if (initialSessionState.data !== null) {
			return;
		}

		const raw = await storage.getItem(localCacheName);
		const cached = raw
			? safeJSONParse<{ user: User; session: Session }>(raw)
			: null;
		const expiresAt = cached?.session?.expiresAt;
		const expiresAtMs = expiresAt ? new Date(expiresAt).getTime() : Number.NaN;
		const fresh =
			!!cached?.user?.id && !!cached.session?.id && expiresAtMs > Date.now();
		if (fresh && sessionAtom.get() === initialSessionState) {
			sessionAtom.set({
				...initialSessionState,
				data: cached,
				error: null,
			});
		}
	};
	const hydrateSessionCache = () => {
		if (!sessionCacheHydration) {
			sessionCacheHydration = restoreSessionCache().catch((error) => {
				sessionCacheHydration = undefined;
				throw error;
			});
		}
		return sessionCacheHydration;
	};
	const clearSessionCache = async () => {
		await storage.setItem(cookieName, "{}");
		store?.atoms.session?.set({
			...store.atoms.session.get(),
			data: null,
			error: null,
			isPending: false,
		});
		await storage.setItem(localCacheName, "{}");
	};

	const nativeScheme = opts.scheme.trim().toLowerCase();

	if (!nativeScheme) {
		throw new Error(
			"A URL scheme is required. Please provide a scheme in the client options.",
		);
	}
	return defineNitroClientPlugin({
		id: "nitro",
		version: PACKAGE_VERSION,
		getActions(_fetch: unknown, $store) {
			store = $store;
			installDeepLinkConsumption({
				nativeScheme,
				storage,
				cookieName,
				notify: () => store?.notify("$sessionSignal"),
			});
			return {
				/**
				 * Get the stored cookie.
				 *
				 * @example
				 * ```ts
				 * const cookie = await client.getCookie();
				 * fetch("https://api.example.com", {
				 * 	headers: {
				 * 		cookie,
				 * 	},
				 * });
				 * ```
				 */
				getCookie: async () => {
					const storedCookie = await storage.getItem(cookieName);
					return getCookie(storedCookie);
				},
			};
		},
		fetchPlugins: [
			{
				id: "nitro",
				name: "Nitro",
				hooks: {
					async onSuccess(context) {
						const { pathname } = new URL(context.request.url);
						const setCookie = context.response.headers.get("set-cookie");
						if (setCookie) {
							// Only process and notify if the Set-Cookie header contains better-auth cookies
							// This prevents infinite refetching when other cookies (like Cloudflare's __cf_bm) are present
							if (hasBetterAuthCookies(setCookie, cookiePrefix)) {
								const update = await storage.updateItem(
									cookieName,
									(currentValue) =>
										getSetCookie(setCookie, currentValue ?? undefined),
								);
								// Only notify $sessionSignal if the session cookie values actually changed
								// This prevents infinite refetching when the server sends the same cookie with updated expiry
								if (
									update &&
									hasSessionCookieChanged(update.previousValue, update.value)
								) {
									store?.notify("$sessionSignal");
								}
							}
						}

						if (pathname.endsWith("/get-session") && !opts?.disableCache) {
							const data = context.data;
							await storage.setItem(localCacheName, JSON.stringify(data));
						}
						if (pathname.endsWith("/sign-out")) {
							await clearSessionCache();
						}

						const isSignInRequest =
							pathname.endsWith("/sign-in") || pathname.includes("/sign-in/");
						const isLinkSocialRequest = pathname.endsWith("/link-social");
						const requestBody = context.request?.body;
						const isIdTokenRequest =
							typeof requestBody === "string" &&
							requestBody.includes("idToken");
						if (
							context.data?.redirect &&
							(isSignInRequest || isLinkSocialRequest) &&
							!isIdTokenRequest // id token is used for silent sign-in
						) {
							const callbackURL =
								typeof requestBody === "string"
									? safeJSONParse<{ callbackURL?: string | undefined }>(requestBody)
										?.callbackURL
									: undefined;
							const signInURL = context.data?.url;
							if (!signInURL || !callbackURL) return;
							const Browser = await loadWebBrowser();
							try {
								Browser.dismissAuthSession?.();
							} catch {
								// Some platforms do not expose a dismissable auth session.
							}

							const storedCookieJson = await storage.getItem(cookieName);
							const oauthStateValue = getOAuthStateValue(
								storedCookieJson,
								cookiePrefix,
							);
							const params = new URLSearchParams({
								authorizationURL: signInURL,
							});
							if (oauthStateValue) {
								params.append("oauthState", oauthStateValue);
							}
							const proxyURL = `${context.request.baseURL}${authorizationProxyPath}?${params.toString()}`;
							const result = await Browser.openAuthSessionAsync(
								proxyURL,
								callbackURL,
								opts?.webBrowserOptions,
							);
							if (result.type !== "success" || !result.url) return;
							const url = new URL(result.url);
							if (url.protocol !== `${nativeScheme}:`) return;
							const cookie = url.searchParams.get("cookie");
							if (!cookie) return;
							const update = await storage.updateItem(
								cookieName,
								(currentValue) =>
									getSetCookie(cookie, currentValue ?? undefined),
							);
							if (update) {
								store?.notify("$sessionSignal");
							}
						}
					},
				},
				async init(url, options) {
					const { pathname } = new URL(url, options?.baseURL);
					if (pathname.endsWith("/get-session")) {
						await hydrateSessionCache();
					}
					options = options || {};
					options.credentials = "omit";
					const isIdTokenRequest = options.body?.idToken !== undefined;

					if (isIdTokenRequest) {
						const isLinkSocial = pathname.endsWith("/link-social");
						// ID token sign-in validates the provider token directly. Link-social
						// still needs the current session cookie, so it also needs an origin
						// header for the server-side CSRF check.
						const storedCookie = isLinkSocial
							? await storage.getItem(cookieName)
							: null;
						const cookie = getCookie(storedCookie);
						options.headers = {
							...options.headers,
							...(cookie ? { cookie } : {}),
							...(isLinkSocial
								? { [nativeOriginHeader]: getOrigin(nativeScheme) }
								: {}),
							"x-skip-oauth-proxy": "true",
						};
					} else {
						const storedCookie = await storage.getItem(cookieName);
						const cookie = getCookie(storedCookie);
						options.headers = {
							...options.headers,
							...(cookie ? { cookie } : {}),
							[nativeOriginHeader]: getOrigin(nativeScheme),
							"x-skip-oauth-proxy": "true",
						};
						for (const key of [
							"callbackURL",
							"newUserCallbackURL",
							"errorCallbackURL",
						] as const) {
							const value = options.body?.[key];
							if (typeof value === "string" && value.startsWith("/")) {
								options.body[key] = createURL(value, nativeScheme);
							}
						}
						if (pathname.endsWith("/sign-out")) {
							await clearSessionCache();
						}
					}
					return {
						url,
						options: options as ClientFetchOption,
					};
				},
			},
		],
	});
};

export { parseSetCookieHeader } from "better-auth/cookies/utils";
