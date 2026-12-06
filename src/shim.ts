/**
 * NitroUI <= 0.3.x installs `globalThis.process = { env: "development" }`,
 * where `env` is a bare string instead of an object. Better Auth core creates
 * its logger at module load time and probes `"CI" in process.env`, which throws
 * `TypeError: right operand of 'in' is not an object` on that shape.
 *
 * Normalize `process.env` to the object shape Node libraries expect. This is
 * a pure compatibility shim: it only activates when `env` is missing or is
 * not an object, so it never touches a conforming runtime.
 *
 * Import this module for its side effect before importing any `better-auth`
 * module in a NitroUI app:
 *
 *   import 'better-auth-nitro-ui/shim'
 *
 * It is also applied automatically as the first evaluation step of
 * `better-auth-nitro-ui/client`.
 */
const processLike = (globalThis as { process?: { env?: unknown } }).process

if (processLike !== undefined && (typeof processLike.env !== 'object' || processLike.env === null)) {
	const fallback = typeof processLike.env === 'string' ? processLike.env : 'development'
	try {
		processLike.env = { NODE_ENV: fallback }
	} catch {
		// A frozen `process` object cannot be repaired; leave it as-is.
	}
}

// Better Auth's client treats environments without a `window` global as
// server-side: the session atom never fires its initial fetch, so useSession
// is stuck in isPending forever. NitroUI is a client runtime, so provide the
// same `window` alias React Native does. Every other `window` usage in the
// client is defensive: without `location`, `addEventListener`, or `document`,
// the redirect plugin and the focus/online/broadcast managers stay inert.
// Never alias `window` in real server runtimes (Node/Bun): it would flip
// Better Auth's server-side detection to browser mode when this module is
// imported outside the app. NitroUI's own `process` substitute has no
// `versions`, so the check still allows the alias there.
const globalScope = globalThis as { window?: unknown }
const processVersions = (globalThis as { process?: { versions?: unknown } }).process?.versions
if (typeof globalScope.window === 'undefined' && processVersions === undefined) {
	globalScope.window = globalThis
}
