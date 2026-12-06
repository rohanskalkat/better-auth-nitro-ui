# better-auth-nitro-ui

Standalone [Better Auth](https://www.better-auth.com/) server and client integration for [NitroUI](https://github.com/margelo/nitro-ui) applications, replicating the behavior and plugin architecture of `@better-auth/expo`.

> **Status:** Initial package scaffold (`"private": true` until server and client plugins are implemented).

## Planned Entrypoints

- `better-auth-nitro-ui` — Server plugin (mirrors `@better-auth/expo`)
- `better-auth-nitro-ui/client` — NitroUI client plugin (mirrors `@better-auth/expo/client`)
- `better-auth-nitro-ui/plugins` — Additional NitroUI client plugins (mirrors `@better-auth/expo/plugins`)

## Development

```sh
bun install
bun run typecheck
bun run test
bun run build
bun run check
bun run pack:check
```
