import './shim'
import type {
	BetterAuthClientPlugin,
	ClientFetchOption,
	ClientStore,
} from "@better-auth/core";
import type { Session, User } from "@better-auth/core/db";
import {
	getCookie,
	getOAuthStateValue,
	getSetCookie,
	hasBetterAuthCookies,
	hasSessionCookieChanged,
	normalizeScheme,
} from "./cookies";
import { installDeepLinkConsumption, mergeDeepLinkCookie } from "./deep-links";
import { notifyLastLoginMethod } from "./last-login-hook";
import { installNitroFocusManager, installNitroOnlineManager } from "./session-refresh";
import type { NitroAuthStorage } from "./storage";
import { createManagedStorage } from "./storage";
import { PACKAGE_VERSION } from "./version";

export { getCookie, getSetCookie, hasBetterAuthCookies } from "./cookies";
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

function defineNitroClientPlugin<Plugin extends BetterAuthClientPlugin>(
	plugin: Plugin,
): Plugin {
	return plugin;
}

function readStringProperty(obj: object, key: string): string | undefined {
	const value: unknown = Reflect.get(obj, key);
	return typeof value === "string" ? value : undefined;
}

function parseRequestBodyFields(body: unknown): {
	callbackURL?: string | undefined;
	provider?: string | undefined;
} {
	let target: unknown = body;
	if (typeof body === "string") {
		try {
			target = JSON.parse(body);
		} catch {
			return {};
		}
	}
	if (typeof target !== "object" || target === null || Array.isArray(target)) {
		return {};
	}
	return {
		callbackURL: readStringProperty(target, "callbackURL"),
		provider: readStringProperty(target, "provider"),
	};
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
	installNitroOnlineManager();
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

	const trimmedScheme = opts.scheme.trim();

	if (!trimmedScheme) {
		throw new Error(
			"A URL scheme is required. Please provide a scheme in the client options.",
		);
	}

	const nativeScheme = normalizeScheme(trimmedScheme);

	if (!nativeScheme) {
		throw new Error(
			`Invalid URL scheme "${opts.scheme}". Pass the scheme name without "://" (for example, "myapp").`,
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
				cookiePrefix,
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
							const { callbackURL, provider } = parseRequestBodyFields(requestBody);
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
							const merged = await mergeDeepLinkCookie(
								result.url,
								nativeScheme,
								storage,
								cookieName,
								cookiePrefix,
							);
							if (merged.written && isSignInRequest) {
								await notifyLastLoginMethod(store, {
									provider,
									callbackUrl: result.url,
								});
							}
							if (merged.sessionChanged) {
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
