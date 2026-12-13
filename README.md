# better-auth-nitro-ui

[![npm version](https://img.shields.io/npm/v/better-auth-nitro-ui)](https://www.npmjs.com/package/better-auth-nitro-ui)

Standalone [Better Auth](https://www.better-auth.com/) server and client integration for NitroUI applications on **iOS, Android, and macOS** (including desktop apps built with `nitro-ui-macos` / `nitro-ui-desktop`). It provides the same native authentication model as `@better-auth/expo` without depending on Expo or React Native.

## Installation

Install in the NitroUI application alongside the native modules for your target platform(s):

- **iOS & Android** (with Keychain / Keystore storage):

  ```sh
  bun add better-auth-nitro-ui better-auth nitro-web-browser nitro-compat nitro-keychain nitro-network-info
  ```

- **macOS** (with MMKV storage, recommended for now — requires `nitro-web-browser >= 0.2.0`):

  ```sh
  bun add better-auth-nitro-ui better-auth nitro-web-browser nitro-compat nitro-mmkv nitro-network-info
  ```

- **All platforms (iOS, Android, and macOS)** in one app:

  ```sh
  bun add better-auth-nitro-ui better-auth nitro-web-browser nitro-compat nitro-keychain nitro-mmkv nitro-network-info
  ```

- **Server only:**

  ```sh
  bun add better-auth-nitro-ui better-auth
  ```

`nitro-web-browser`, `nitro-compat`, `nitro-keychain`, `nitro-mmkv`, and `nitro-network-info` contain native code and must be installed as direct dependencies of the NitroUI application so the CLI autolinks them; run your platform's native preparation step after installing (`nitro-ui prepare` on iOS/Android, or `nitro-ui-macos prepare` / macOS build on macOS).

The native peer dependencies are marked optional so minimal setups can omit what they do not use:

- `nitro-web-browser` — browser-based OAuth sessions (`>= 0.2.0`; supports iOS, Android, and macOS and requires `nitro-compat` as a peer dependency);
- `nitro-compat` — `AppState` and `Linking` primitives (`>= 0.1.0`) used for foreground session refetch, cold-start and warm deep-link cookie consumption, and `nitro-web-browser` Android redirect handling;
- `nitro-keychain` — optional built-in keychain/keystore storage adapter (`createKeychainStorage()`), which applications using `nitro-mmkv` or another custom `NitroAuthStorage` can skip;
- `nitro-network-info` — connectivity state (`>= 0.1.0`; iOS, Android, and macOS) used for session refetch when network connectivity is restored and to hold refetches while offline. Requires `ACCESS_NETWORK_STATE` in `AndroidManifest.xml` on Android (see its README).

Email/password-only apps never invoke the browser module and can omit `nitro-web-browser` (as well as `nitro-compat` if foreground refetch and deep-link consumption are not needed, and `nitro-network-info` if connectivity refetch is not needed).

## Entrypoints

- `better-auth-nitro-ui` — Better Auth server plugin
- `better-auth-nitro-ui/client` — Better Auth client plugin
- `better-auth-nitro-ui/adapters/keychain` — optional `nitro-keychain` storage adapter
- `better-auth-nitro-ui/plugins` — optional client plugins (`lastLoginMethodClient`)
- `better-auth-nitro-ui/shim` — runtime compatibility shim normalizing `process.env` and `globalThis.window` for NitroUI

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

The shim only activates when `process.env` is missing or not an object, so it is a no-op in conforming runtimes. It also runs automatically when `better-auth-nitro-ui/client` is imported, but a direct `better-auth/*` import that is evaluated earlier in the module graph can still crash first — the entry-file import is the reliable ordering. When `nitro-compat` is installed, import it immediately after the shim so native lifecycle and incoming-link hooks initialize cleanly across dev reloads:

```ts
import 'better-auth-nitro-ui/shim'
import 'nitro-compat'
```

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

The client uses `nitro-web-browser` (with its `nitro-compat` peer dependency) for system authentication sessions. Install and configure both in the consuming NitroUI application.

### Last login method plugin

To track which authentication method the user most recently signed in with (adapted from `@better-auth/expo/plugins`), add `lastLoginMethodClient` from `better-auth-nitro-ui/plugins`:

```ts
import { createAuthClient } from 'better-auth/react'
import { nitroClient } from 'better-auth-nitro-ui/client'
import { lastLoginMethodClient } from 'better-auth-nitro-ui/plugins'

export const authClient = createAuthClient({
  baseURL: 'https://api.example.com/api/auth',
  plugins: [
    nitroClient({ scheme: 'myapp', storage }),
    lastLoginMethodClient({ storage }),
  ],
})

const lastMethod = await authClient.getLastUsedLoginMethod()
const usedGoogle = await authClient.isLastUsedLoginMethod('google')
await authClient.clearLastUsedLoginMethod()
```

Unlike `@better-auth/expo/plugins`, the plugin actions are async (`Promise`) so they work cleanly with async `NitroAuthStorage` backends such as `createKeychainStorage()`. When used alongside `nitroClient`, it records both fetch-based sign-ins (email/password, email OTP, `/callback/:provider`, `/siwe/verify`, passkey, and ID-token `signIn.social`) and browser-based `signIn.social` completions.

## Platform setup

- **iOS:** Browser OAuth (`ASWebAuthenticationSession`) works without registering your custom scheme in `CFBundleURLTypes`. Register `CFBundleURLTypes` (or Associated Domains) if you want cold-start/warm magic-link or SSO deep links via `nitro-compat`.
- **Android:** Register Custom Tabs `<queries>`, `BrowserProxyActivity`, and `BrowserRedirectActivity` (with your scheme) in `AndroidManifest.xml` per the `nitro-web-browser` setup, and keep `android:launchMode="singleTask"` or `"singleTop"` on `MainActivity`. If you omit `nitro-web-browser`, register your scheme `<intent-filter>` on `MainActivity` directly for `nitro-compat` deep links.
- **macOS:** Browser OAuth (`ASWebAuthenticationSession` via `nitro-web-browser >= 0.2.0`) works without `CFBundleURLTypes`. Register `CFBundleURLTypes` in your macOS `Info.plist` if you want magic-link or SSO deep-link consumption via `nitro-compat`. Use `nitro-mmkv` (or another custom `NitroAuthStorage`) instead of `nitro-keychain` on macOS for now (see [Storage providers](#storage-providers)).

## Storage contract

The client accepts any sync or async string storage implementing:

```ts
interface NitroAuthStorage {
  getItem(key: string): string | null | Promise<string | null>
  setItem(key: string, value: string): void | Promise<void>
  removeItem?(key: string): void | Promise<void>
}
```

`createManagedStorage` wraps your storage automatically with key normalization, chunking into native-store-sized entries, and serialized per-key writes.

## Storage providers

### `nitro-mmkv` (recommended on macOS; cross-platform)

Works across iOS, Android, and macOS (and is recommended on macOS while `nitro-keychain` has the macOS query issue noted below):

```ts
import { MMKV } from 'nitro-mmkv'
import type { NitroAuthStorage } from 'better-auth-nitro-ui/client'

const mmkv = new MMKV({ id: 'better-auth' })

export const mmkvStorage: NitroAuthStorage = {
  getItem: (key) => mmkv.getString(key) ?? null,
  setItem: (key, value) => {
    mmkv.set(key, value)
  },
  removeItem: (key) => {
    mmkv.remove(key)
  },
}
```

Pass `mmkvStorage` as `storage` to `nitroClient({ scheme, storage: mmkvStorage })`. Unlike `nitro-keychain`, `nitro-mmkv` stores data unencrypted inside the application's private data directory (scoped to the app).

### `nitro-keychain` (`better-auth-nitro-ui/adapters/keychain`, recommended on iOS & Android)

`createKeychainStorage()` stores Better Auth values as credential passwords using `nitro-keychain`. Keys are mapped to unique service names under the `better-auth-nitro-ui` prefix. Empty-string tombstones are represented by deleting the credential because Keychain and Keystore credentials cannot contain empty passwords.

```ts
import { createKeychainStorage } from 'better-auth-nitro-ui/adapters/keychain'

const storage = createKeychainStorage({
  servicePrefix: 'com.example.myapp.auth',
  // Additional nitro-keychain options are passed through.
})
```

> **Known issue on macOS:** `nitro-keychain@0.1.0` writes credentials with `kSecUseDataProtectionKeychain: true` (`SecItemAdd`) while omitting that flag from read, existence, and delete queries (`SecItemCopyMatching` / `SecItemDelete`) and requiring macOS keychain signing entitlements. As a result, `createKeychainStorage()` does not persist/read sessions reliably on macOS. Use `nitro-mmkv` (or another custom `NitroAuthStorage`) on macOS for now.

On the iOS Simulator, keychain operations require a signed application build. NitroUI's default build pipeline currently produces unsigned (`CODE_SIGNING_ALLOWED=NO`) builds that cannot use the data-protection keychain, so sign the simulator build ad-hoc — no developer account needed:

```sh
xcodebuild -project ios/NitroUI.xcodeproj -scheme NitroUI -configuration Debug \
  -destination "platform=iOS Simulator,id=<simulator-udid>" \
  -derivedDataPath .nitro/build \
  CODE_SIGNING_ALLOWED=YES CODE_SIGN_IDENTITY=- build
```

The storage layer degrades gracefully when the keychain is unavailable — reads become cache misses and writes become no-ops, so sessions work ephemerally instead of crashing — but persistence across relaunches requires the signed build. Android emulators can exercise the real keychain/keystore adapter directly.

### Per-platform or custom storage

If your app targets mobile and macOS together (using `nitro-ui-macos` alongside mobile targets), select MMKV on macOS and Keychain/Keystore on iOS/Android:

```ts
import { createAuthClient } from 'better-auth/react'
import { Platform } from 'nitro-ui-core'
import { createKeychainStorage } from 'better-auth-nitro-ui/adapters/keychain'
import { nitroClient } from 'better-auth-nitro-ui/client'

// `mmkvStorage` from the section above
const storage =
  Platform.OS === 'macos'
    ? mmkvStorage
    : createKeychainStorage({ servicePrefix: 'com.example.myapp.auth' })

export const authClient = createAuthClient({
  baseURL: 'https://api.example.com/api/auth',
  plugins: [nitroClient({ scheme: 'myapp', storage })],
})
```

You can also pass any custom sync or async `NitroAuthStorage` implementation (for example an in-memory `Map` for ephemeral sessions or tests).

## Provenance

This package is a selective TypeScript adaptation of `@better-auth/expo@1.7.29`, with Expo and React Native dependencies replaced by NitroUI-native dependencies. Upstream MIT copyright attribution is preserved in `LICENSE`.

## Supported flows and limitations

Supported (iOS, Android, and macOS with `nitro-web-browser >= 0.2.0` and `nitro-compat >= 0.1.0`):

- email/password and other non-browser Better Auth flows through the standard Better Auth client;
- persistent native cookies and cold-start session cache hydration;
- browser-based social/OAuth authorization through `nitro-web-browser` and the server authorization proxy;
- deep-link cookie propagation for trusted custom-scheme callbacks handled by the Better Auth server plugin;
- foreground session refetch and deep-link consumption (cold-start and warm) when `nitro-compat` is installed;
- session refetch when network connectivity is restored (and refetch suppression while offline) when `nitro-network-info` is installed, matching upstream `@better-auth/expo`'s `expo-network` wiring;
- optional wire compatibility with existing `@better-auth/expo` backends.

Current limitations:

- **`nitro-keychain` on macOS:** `nitro-keychain@0.1.0` writes to the macOS Data Protection Keychain while querying/deleting without `kSecUseDataProtectionKeychain: true` (and requires signing entitlements), so `createKeychainStorage()` does not persist/read items reliably on macOS. Use `nitro-mmkv` (or another `NitroAuthStorage`) on macOS for now.
- **Optional `nitro-compat` hooks:** Foreground refetch and deep-link consumption require the optional [`nitro-compat`](https://github.com/rohanskalkat/nitro-packages/tree/main/packages/nitro-compat) package and your scheme registered on iOS/macOS URL types and Android `BrowserRedirectActivity` (or `MainActivity` when `nitro-web-browser` is not used), since NitroUI does not expose lifecycle or incoming-link primitives itself. Without `nitro-compat`, both features degrade silently, matching earlier behavior. Similarly, connectivity refetch requires the optional [`nitro-network-info`](https://github.com/rohanskalkat/nitro-packages/tree/main/packages/nitro-network-info) package; without it the client stays treated as online and only foreground refetch applies.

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
