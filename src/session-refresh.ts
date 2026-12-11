/**
 * Foreground session refetch support.
 *
 * Better Auth core resolves focus and online managers through well-known
 * global symbol keys and subscribes to them when the client initializes. In
 * NitroUI there is no document visibility or navigator connectivity, so the
 * default managers never fire. This module replaces the focus manager with
 * one backed by nitro-rn-compat's AppState, so sessions refetch when the app
 * returns to the foreground.
 *
 * nitro-rn-compat is an optional dependency: the binding is a lazy dynamic
 * import, and when the package is absent the manager simply never fires.
 */

type FocusListener = (focused: boolean) => void

interface FocusManagerShape {
	setFocused(focused: boolean): void
	subscribe(listener: FocusListener): () => void
	setup(): () => void
}

interface AppStateLike {
	addEventListener(
		type: "change",
		listener: (state: string) => void,
	): { remove(): void }
}

const kFocusManager = Symbol.for("better-auth:focus-manager")

type FocusManagerGlobal = {
	[key: symbol]: FocusManagerShape | undefined
}

class NitroFocusManager implements FocusManagerShape {
	private listeners = new Set<FocusListener>()
	private foregrounded = true
	private binding: Promise<void> | undefined
	private subscription: { remove(): void } | undefined

	subscribe(listener: FocusListener): () => void {
		this.listeners.add(listener)
		return () => {
			this.listeners.delete(listener)
		}
	}

	setFocused(focused: boolean): void {
		for (const listener of this.listeners) {
			listener(focused)
		}
	}

	setup(): () => void {
		if (!this.binding) {
			this.binding = this.bindAppState()
		}
		return () => {
			this.subscription?.remove()
			this.subscription = undefined
			this.binding = undefined
		}
	}

	private async bindAppState(): Promise<void> {
		let appState: AppStateLike | undefined
		try {
			const module = (await import("nitro-rn-compat")) as {
				AppState?: AppStateLike
			}
			appState = module.AppState
		} catch {
			// nitro-rn-compat is not installed or the runtime is not NitroUI;
			// foreground refetch is unavailable and the manager stays quiet.
			return
		}
		if (!appState) {
			return
		}
		this.subscription = appState.addEventListener("change", (state) => {
			// Only transitions into the foreground fire. Better Auth's session
			// refresh ignores the boolean and treats every focus event as a
			// refetch trigger, so emitting unfocused events would consume the
			// five second rate-limit window while backgrounding and suppress
			// the foreground refetch that matters.
			if (state === "active" && !this.foregrounded) {
				this.foregrounded = true
				this.setFocused(true)
			} else if (state !== "active") {
				this.foregrounded = false
			}
		})
	}
}

let installed: NitroFocusManager | undefined

/**
 * Install the AppState-backed focus manager over Better Auth's default.
 * Idempotent; safe to call whenever a client is created.
 */
export function installNitroFocusManager(): void {
	if (installed) {
		return
	}
	installed = new NitroFocusManager()
	;(globalThis as FocusManagerGlobal)[kFocusManager] = installed
}

/** Test hook: restore the uninstalled state. */
export function uninstallNitroFocusManagerForTests(): void {
	;(globalThis as FocusManagerGlobal)[kFocusManager] = undefined
	installed = undefined
}
