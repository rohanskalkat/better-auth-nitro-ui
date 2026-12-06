# better-auth-nitro-ui

Standalone [Better Auth](https://www.better-auth.com/) server and client integration for NitroUI applications. It provides the same native authentication model as `@better-auth/expo` without depending on Expo or React Native.

> **Status:** Initial implementation (`"private": true` until release readiness is confirmed).

## Installation

```sh
bun add better-auth-nitro-ui better-auth
# For native client integrations:
bun add nitro-web-browser nitro-keychain
```

`nitro-web-browser` and `nitro-keychain` are optional peer dependencies because they contain native code. Install them in the consuming NitroUI application and run its normal native preparation step.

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

Storage is injected explicitly. A scheme is required and is used to construct native callback URLs.

```ts
import { createAuthClient } from 'better-auth/client'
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

`nitro-keychain` is an optional peer dependency because it contains native code and must be installed and linked by the consuming application. On the iOS Simulator, keychain operations require a signed application build; unsigned `CODE_SIGNING_ALLOWED=NO` harness builds can exercise the storage contract with another storage implementation, while Android emulators can exercise the real keychain/keystore adapter directly.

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

## Validation

```sh
bun install
bun run typecheck
bun run test
bun run build
bun run check
bun run pack:check
```
