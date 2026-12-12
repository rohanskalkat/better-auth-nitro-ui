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

import { getSetCookie } from "./client"
import type { ManagedNitroAuthStorage } from "./storage"

interface LinkingLike {
	getInitialURL(): Promise<string | null>
	addEventListener(
		type: "url",
		listener: (event: { url: string }) => void,
	): { remove(): void }
}

async function loadLinking(): Promise<LinkingLike | undefined> {
	try {
		const compatModule = await import("nitro-compat")
		return compatModule.Linking
	} catch {
		return undefined
	}
}

/**
 * Merge the cookie payload of a trusted deep link into storage. Returns true
 * when the merged cookie was written, matching the browser return flow.
 * Exported for tests.
 */
export async function mergeDeepLinkCookie(
	urlString: string,
	nativeScheme: string,
	storage: ManagedNitroAuthStorage,
	cookieName: string,
): Promise<boolean> {
	const normalizedScheme = nativeScheme.trim().toLowerCase()
	if (!normalizedScheme) {
		return false
	}
	let url: URL
	try {
		url = new URL(urlString)
	} catch {
		return false
	}
	// The scheme check is the trust boundary: only links in the application's
	// own scheme may write cookies.
	if (url.protocol !== `${normalizedScheme}:`) {
		return false
	}
	const cookie = url.searchParams.get("cookie")
	if (!cookie) {
		return false
	}
	const written = await storage.updateItem(cookieName, (currentValue) =>
		getSetCookie(cookie, currentValue ?? undefined),
	)
	return written !== null
}

/**
 * Consume the cold-start deep link once and subscribe to warm links for the
 * lifetime of the client. Fire-and-forget: safe to call without awaiting.
 */
export function installDeepLinkConsumption(options: {
	nativeScheme: string
	storage: ManagedNitroAuthStorage
	cookieName: string
	notify: () => void
}): void {
	const { nativeScheme, cookieName, notify } = options
	void (async () => {
		const linking = await loadLinking()
		if (!linking) {
			return
		}
		const consume = async (url: string) => {
			const changed = await mergeDeepLinkCookie(
				url,
				nativeScheme,
				options.storage,
				cookieName,
			)
			if (changed) {
				notify()
			}
		}
		linking.addEventListener("url", ({ url }) => {
			void consume(url)
		})
		const initialUrl = await linking.getInitialURL()
		if (initialUrl) {
			await consume(initialUrl)
		}
	})().catch(() => {
		// Deep-link consumption is best-effort; a failure must never break the client.
	})
}
