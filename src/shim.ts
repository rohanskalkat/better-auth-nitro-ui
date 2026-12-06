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
	processLike.env = { NODE_ENV: fallback }
}
