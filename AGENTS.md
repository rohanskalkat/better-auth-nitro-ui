# Working on better-auth-nitro-ui

Standalone Better Auth server and client integration package for NitroUI applications.

## Commands

- Install: `bun install`
- Typecheck: `bun run typecheck`
- Tests: `bun run test`
- Build: `bun run build`
- Full validation: `bun run check`
- Package tarball check: `bun run pack:check`

## Conventions

- Keep strict TypeScript checks clean and avoid `any`, type assertions, and non-null assertions in new code.
- Keep `"private": true` in `package.json` until the implementation is ready to publish.
- Do not publish unless the user explicitly asks.
- Do not commit secrets or tokens.
- Commit without any co-author trailer or mention of a co-author, and do not push unless the user explicitly asks.
