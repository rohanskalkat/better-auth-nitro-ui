# Working on better-auth-nitro-ui

Standalone Better Auth server and client integration package for NitroUI applications.

## Commands

- Install: `bun install`
- Typecheck: `bun run typecheck`
- Tests: `bun run test`
- Build: `bun run build`
- Full validation: `bun run check`
- Package tarball check: `bun run pack:check`
- Hono example server: `bun run example:server`
- NitroUI example dev server: `bun run example:app`

## Conventions

- Keep strict TypeScript checks clean and avoid `any`, type assertions, and non-null assertions in new code.
- Keep `"private": true` in `package.json` until the implementation is ready to publish.
- Do not publish unless the user explicitly asks.
- Do not commit secrets or tokens.
- Examples live in `examples/`; the Hono server persists auth data through libsql/Drizzle, and `examples/AuthExample` is a permanent native iOS/Android project.
- Commit without any co-author trailer or mention of a co-author, and do not push unless the user explicitly asks.
