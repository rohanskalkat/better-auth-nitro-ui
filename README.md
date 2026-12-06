# better-auth-nitro-ui

[![npm version](https://img.shields.io/npm/v/better-auth-nitro-ui)](https://www.npmjs.com/package/better-auth-nitro-ui)

Standalone [Better Auth](https://www.better-auth.com/) server and client integration for NitroUI applications. It provides the same native authentication model as `@better-auth/expo` without depending on Expo or React Native.

## Installation

Install in the NitroUI application:

```sh
bun add better-auth-nitro-ui better-auth nitro-web-browser nitro-keychain
```

`nitro-web-browser` and `nitro-keychain` contain native code; run the application's normal native preparation step after installing so the modules are linked. On the server, only `better-auth-nitro-ui` and `better-auth` are needed:

```sh
bun add better-auth-nitro-ui better-auth
```

The two native packages are marked optional peer dependencies only so unusual setups can omit them — email/password-only apps never invoke the browser module, and applications with their own storage implementation can skip the keychain adapter. Typical applications should install both.

## Entrypoints

- `better-auth-nitro-ui` — Better Auth server plugin
- `better-auth-nitro-ui/client` — Better Auth client plugin
- `better-auth-nitro-ui/adapters/keychain` — optional `nitro-keychain` storage adapter

## Server setup

```ts
import { betterAuth } from 'better-auth'
import { nitro } from 'better-auth-nitro-ui'

export const auth = betterAuth({
  plugins: [nitro()],
  trustedOrigins: ['myapp://'],
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    },
  },
})
```

The server plugin:

- accepts the native origin from the `nitro-origin` header;
- validates trusted custom-scheme redirects;
- injects cookies into trusted native deep links;
- exposes `/nitro-authorization-proxy` for browser-based OAuth;
- validates proxy targets against configured OAuth provider authorization endpoints.

For interoperability with an existing backend or client using `@better-auth/expo`, enable Expo-compatible wire names on both sides:

```ts
nitro({ expoCompatibility: true })
```

Compatibility mode uses `expo-origin` and `/expo-authorization-proxy`. It is a protocol setting only; it does not add Expo runtime dependencies.

## Client setup

### process.env compatibility shim

NitroUI 0.3.x installs `globalThis.process = { env: "development" }` where `env` is a bare string. Better Auth core probes `process.env` with the `in` operator while its modules evaluate, which crashes the app at startup with `TypeError: right operand of 'in' is not an object`. Add the shim as the first import of your app entry file so the shape is normalized before any `better-auth` module evaluates:

```ts
import 'better-auth-nitro-ui/shim'
```

The shim only activates when `process.env` is missing or not an object, so it is a no-op in conforming runtimes. It also runs automatically when `better-auth-nitro-ui/client` is imported, but a direct `better-auth/*` import that is evaluated earlier in the module graph can still crash first — the entry-file import is the reliable ordering.

Storage is injected explicitly. A scheme is required and is used to construct native callback URLs.

```ts
import { createAuthClient } from 'better-auth/react'
import { nitroClient } from 'better-auth-nitro-ui/client'
import { createKeychainStorage } from 'better-auth-nitro-ui/adapters/keychain'

export const authClient = createAuthClient({
  baseURL: 'https://api.example.com/api/auth',
  plugins: [
    nitroClient({
      scheme: 'myapp',
      storage: createKeychainStorage(),
    }),
  ],
})
```

Use `better-auth/react` rather than `better-auth/client` so React hooks such as `useSession` are available.

Relative callback paths are converted into application deep links:

```ts
await authClient.signIn.social({
  provider: 'google',
  callbackURL: '/dashboard', // becomes myapp:///dashboard
})
```

When `expoCompatibility` is enabled, use the same setting on the client:

```ts
nitroClient({
  scheme: 'myapp',
  storage: createKeychainStorage(),
  expoCompatibility: true,
})
```

The client uses `nitro-web-browser` for system authentication sessions. Install and configure it in the consuming NitroUI application.

## Storage contract

The client accepts any async-first string storage implementing:

```ts
interface NitroAuthStorage {
  getItem(key: string): string | null | Promise<string | null>
  setItem(key: string, value: string): void | Promise<void>
  removeItem?(key: string): void | Promise<void>
}
```

The implementation normalizes keys for native stores, chunks large values into native-store-sized entries, and serializes concurrent writes per key.

## nitro-keychain adapter

`createKeychainStorage()` stores Better Auth values as credential passwords using `nitro-keychain`. Keys are mapped to unique service names under the `better-auth-nitro-ui` prefix. Empty-string tombstones are represented by deleting the credential because Keychain and Keystore credentials cannot contain empty passwords.

```ts
const storage = createKeychainStorage({
  servicePrefix: 'com.example.myapp.auth',
  // Additional nitro-keychain options are passed through.
})
```

On the iOS Simulator, keychain operations require a signed application build. NitroUI's default build pipeline currently produces unsigned (`CODE_SIGNING_ALLOWED=NO`) builds that cannot use the data-protection keychain, so sign the simulator build ad-hoc — no developer account needed:

```sh
xcodebuild -project ios/NitroUI.xcodeproj -scheme NitroUI -configuration Debug \
  -destination "platform=iOS Simulator,id=<simulator-udid>" \
  -derivedDataPath .nitro/build \
  CODE_SIGNING_ALLOWED=YES CODE_SIGN_IDENTITY=- build
```

The storage layer degrades gracefully when the keychain is unavailable — reads become cache misses and writes become no-ops, so sessions work ephemerally instead of crashing — but persistence across relaunches requires the signed build. Android emulators can exercise the real keychain/keystore adapter directly.

## Provenance

This package is a selective TypeScript adaptation of `@better-auth/expo@1.7.29`, with Expo and React Native dependencies replaced by NitroUI-native dependencies. Upstream MIT copyright attribution is preserved in `LICENSE`.

## Supported flows and limitations

Supported:

- email/password and other non-browser Better Auth flows through the standard Better Auth client;
- persistent native cookies and cold-start session cache hydration;
- browser-based social/OAuth authorization through `nitro-web-browser` and the server authorization proxy;
- deep-link cookie propagation for trusted custom-scheme callbacks handled by the Better Auth server plugin;
- optional wire compatibility with existing `@better-auth/expo` backends.

Current limitations:

- The client does not automatically refetch sessions when an app returns to the foreground or when network connectivity is restored. NitroUI does not currently expose first-class lifecycle/connectivity primitives equivalent to React Native `AppState` and `expo-network`.
- Browser-based social sign-in resolves after cookies are merged but does not navigate the application. Navigation remains application-owned, matching Better Auth's native behavior.
- The server can generate trusted deep links containing cookies, but this package does not consume OS-delivered cold-start links because NitroUI does not yet provide a general incoming-link API. Browser Auth Session return URLs are handled internally by `nitro-web-browser`.
- iOS and Android are the intended native targets. Web, desktop, macOS, tvOS, Expo, and React Native runtimes are outside the package scope.
- Client and server `expoCompatibility` settings must match. A compatibility-mode client can also talk to an unmodified backend using `@better-auth/expo`.

## Examples

The repository contains a runnable Hono server and NitroUI application under `examples/`:

- `examples/server` — Hono server using Better Auth, the `nitro()` server plugin, libsql, and Drizzle ORM. Auth tables persist in a local SQLite database (`file:./auth.db` by default; `DATABASE_URL` can also point at a separately running local libsql/sqld server).
- `examples/AuthExample` — NitroUI iOS/Android application using `nitroClient()` and the keychain storage adapter.

First install dependencies and build the workspace package once, because the examples consume it through its package entrypoints:

```sh
bun install
bun run build
```

Start the auth server in one terminal:

```sh
bun run example:server
```

The server listens on port `8787` and creates/migrates `examples/server/auth.db` automatically. Its schema and generated Drizzle migrations live in `examples/server/src/schema.ts` and `examples/server/drizzle/`. Regenerate migrations after schema changes with:

```sh
bun --cwd examples/server db:generate
```

Start the NitroUI dev server in another terminal:

```sh
bun run example:app
```

Press `i` or `a` in the NitroUI dev server to build and open the app. The app uses `authexample://` as its redirect scheme. Android emulator traffic targets the host through `10.0.2.2`; iOS simulator traffic uses `127.0.0.1`. For browser-based OAuth on Android or for any physical device, point both the app's `baseURL` in `examples/AuthExample/src/auth.ts` and the server's `BETTER_AUTH_URL` at the development machine's LAN address. Email/password works on the Android emulator through `10.0.2.2` without that change, but the system browser cannot use the emulator loopback address for provider callbacks.

Google sign-in is optional. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `examples/server/.env` before starting the server; without them the email/password flow remains available and the Google button reports that the provider is not configured. `examples/server/.env.example` lists the supported environment variables.

The Google credentials must come from a **Web application** client in Google Cloud Console — the authorization-code exchange happens on the server, so iOS/Android-type clients cannot work. Register `http://127.0.0.1:8787/api/auth/callback/google` (that is `{BETTER_AUTH_URL}/callback/google`) as an authorized redirect URI, matching the host exactly: `127.0.0.1` and `localhost` are distinct to Google. The `authexample://` deep link is never registered with Google — the browser session reaches it through the server callback. If the OAuth consent screen is in Testing mode, every Google account used must be listed as a test user.

With the auth server running, the example's device integration harness can be run with `bun --cwd examples/AuthExample test:android better-auth --device <adb-serial>` or `bun --cwd examples/AuthExample test:ios better-auth --device <simulator-udid>`.

The NitroUI example uses real keychain storage. Android emulator debug builds can use it directly. iOS simulator keychain access requires a signed application build; unsigned `CODE_SIGNING_ALLOWED=NO` harness-style builds cannot use the data-protection keychain. NitroUI's current text input API also has no secure-entry mode, so the example password field is visible and is intended only for local development credentials.

## Validation

```sh
bun install
bun run build
bun run typecheck
bun run test
bun run check
bun run pack:check
```
