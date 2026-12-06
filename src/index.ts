import type { BetterAuthPlugin } from '@better-auth/core'
import { createAuthMiddleware } from '@better-auth/core/api'
import * as z from 'zod'
import { createAuthorizationProxy, getIssuedOriginIdentifier } from './routes'
import { PACKAGE_VERSION } from './version'

const issuedAuthorizationSchema = z.object({
  url: z.string(),
  redirect: z.literal(true),
})

export interface NitroOptions {
  /**
   * Disable origin override for native API routes.
   * When set to true, the origin header will not be overridden from the
   * configured native-origin header.
   */
  disableOriginOverride?: boolean | undefined
  /**
   * Use the Expo-compatible native wire protocol (`expo-origin` and
   * `/expo-authorization-proxy`) instead of the default Nitro protocol
   * (`nitro-origin` and `/nitro-authorization-proxy`).
   *
   * Enable this when the client is intended to interoperate with an existing
   * Better Auth backend using `@better-auth/expo`.
   *
   * @default false
   */
  expoCompatibility?: boolean | undefined
}

declare module '@better-auth/core' {
  interface BetterAuthPluginRegistry<AuthOptions, Options> {
    nitro: {
      creator: typeof nitro
    }
  }
}

export const nitro = (options?: NitroOptions | undefined) => {
  const expoCompatibility = options?.expoCompatibility ?? false
  const nativeOriginHeader = expoCompatibility ? 'expo-origin' : 'nitro-origin'
  const authorizationProxyPath = expoCompatibility
    ? '/expo-authorization-proxy'
    : '/nitro-authorization-proxy'

  return {
    id: 'nitro',
    version: PACKAGE_VERSION,
    async onRequest(request) {
      if (options?.disableOriginOverride || request.headers.get('origin')) {
        return
      }
      // Native applications cannot rely on the platform browser to provide a
      // meaningful Origin header, so the client sends one explicitly.
      const nativeOrigin = request.headers.get(nativeOriginHeader)
      if (!nativeOrigin) {
        return
      }

      try {
        // Prefer in-place mutation (works on Bun, Node, Deno).
        request.headers.set('origin', nativeOrigin)
        return { request }
      } catch {
        // Cloudflare Workers has immutable headers on incoming requests,
        // so fall back to constructing a new Request.
        const newHeaders = new Headers(request.headers)
        newHeaders.set('origin', nativeOrigin)
        return { request: new Request(request, { headers: newHeaders }) }
      }
    },
    hooks: {
      after: [
        {
          // SSO providers live in the database, so the proxy cannot list their
          // endpoints. Other sign-in routes can return caller-chosen URLs.
          matcher(context) {
            return context.path === '/sign-in/sso'
          },
          handler: createAuthMiddleware(async (ctx) => {
            const issued = issuedAuthorizationSchema.safeParse(
              ctx.context.returned,
            )
            if (!issued.success || !URL.canParse(issued.data.url)) {
              return
            }
            const url = new URL(issued.data.url)
            const state = url.searchParams.get('state')
            if (url.protocol !== 'https:' || !state) {
              return
            }
            // Users can register SSO providers with any endpoint, so only the
            // operator's trusted origins may become proxy targets.
            if (!ctx.context.isTrustedOrigin(url.href)) {
              return
            }
            await ctx.context.internalAdapter.createVerificationValue({
              identifier: getIssuedOriginIdentifier(state, expoCompatibility),
              value: url.origin,
              // Matches the lifetime of the OAuth state record.
              expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            })
          }),
        },
        {
          matcher(context) {
            return !!(
              context.path?.startsWith('/callback') ||
              context.path?.startsWith('/sso/callback') ||
              context.path?.startsWith('/oauth2/callback') ||
              context.path?.startsWith('/magic-link/verify') ||
              context.path?.startsWith('/verify-email')
            )
          },
          handler: createAuthMiddleware(async (ctx) => {
            const headers = ctx.context.responseHeaders
            const location = headers?.get('location')
            if (!location) {
              return
            }
            const isProxyURL = location.includes('/oauth-proxy-callback')
            if (isProxyURL) {
              return
            }
            let redirectURL: URL
            try {
              redirectURL = new URL(location)
            } catch {
              return
            }
            const isHttpRedirect =
              redirectURL.protocol === 'http:' ||
              redirectURL.protocol === 'https:'
            if (isHttpRedirect) {
              return
            }
            const isTrustedOrigin = ctx.context.isTrustedOrigin(location)
            if (!isTrustedOrigin) {
              return
            }
            const cookie = headers?.get('set-cookie')
            if (!cookie) {
              return
            }
            redirectURL.searchParams.set('cookie', cookie)
            ctx.setHeader('location', redirectURL.toString())
          }),
        },
      ],
    },
    endpoints: {
      authorizationProxy: createAuthorizationProxy(
        authorizationProxyPath,
        expoCompatibility,
      ),
    },
    options,
  } satisfies BetterAuthPlugin
}
