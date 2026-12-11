/**
 * @internal
 * INTERNAL MODULE — Not part of the public NuxtFlare API surface.
 *
 * This file provides internal fallback event handler factories for OAuth authentication
 * when `nuxt-auth-utils` is not installed. Direct imports from this file are unsupported;
 * configure OAuth providers via `nuxt.config.ts` (`flare.auth.providers`) and use the
 * built-in `/auth/[provider]` routes.
 */

import {
  defineEventHandler,
  sendRedirect,
  getQuery,
  getRequestHeader,
  createError,
  useRuntimeConfig,
  type RequestEvent,
} from "nuxt/server"

import { beginOAuthState, consumeOAuthState } from "./oauth-state"

/** @internal User profile returned by Google OAuth userinfo endpoint. */
export interface OAuthGoogleUser {
  sub: string
  email: string
  email_verified: boolean
  name: string
  picture?: string
  given_name?: string
  family_name?: string
  [key: string]: any
}

/** @internal Payload passed to internal onSuccess callback. */
export interface OAuthSuccessPayload<T = OAuthGoogleUser> {
  user: T
  tokens: {
    access_token: string
    token_type: string
    expires_in?: number
    refresh_token?: string
    scope?: string
    id_token?: string
    [key: string]: any
  }
}

/** @internal Configuration options for internal Google OAuth event handler. */
export interface DefineOAuthGoogleOptions {
  onSuccess: (
    event: RequestEvent,
    payload: OAuthSuccessPayload<OAuthGoogleUser>,
  ) => unknown | Promise<unknown>
  onError?: (event: RequestEvent, error: unknown) => unknown | Promise<unknown>
}

/**
 * @internal
 * INTERNAL ONLY — Not part of the public NuxtFlare API surface.
 *
 * Internal event handler factory for Google OAuth 2.0 authentication flow.
 * Used exclusively as a fallback by `/api/auth/[provider]` route when `nuxt-auth-utils`
 * is not installed. Do not import or call directly in user code.
 */
export function defineOAuthGoogleEventHandler(options: DefineOAuthGoogleOptions): any {
  return defineEventHandler(async (event: RequestEvent) => {
    const runtimeConfig = (useRuntimeConfig as any)() as any
    const env = (event.context as any)?.cloudflare?.env || {}

    const clientId =
      runtimeConfig.oauth?.google?.clientId ||
      runtimeConfig.google?.clientId ||
      env.NUXT_OAUTH_GOOGLE_CLIENT_ID ||
      env.GOOGLE_CLIENT_ID ||
      process.env.NUXT_OAUTH_GOOGLE_CLIENT_ID ||
      process.env.GOOGLE_CLIENT_ID

    const clientSecret =
      runtimeConfig.oauth?.google?.clientSecret ||
      runtimeConfig.google?.clientSecret ||
      env.NUXT_OAUTH_GOOGLE_CLIENT_SECRET ||
      env.GOOGLE_CLIENT_SECRET ||
      process.env.NUXT_OAUTH_GOOGLE_CLIENT_SECRET ||
      process.env.GOOGLE_CLIENT_SECRET

    if (!clientId || !clientSecret) {
      throw createError({
        statusCode: 500,
        statusMessage: "Internal Server Error",
        message: "Google OAuth credentials (clientId / clientSecret) are not configured.",
      })
    }

    const host =
      getRequestHeader(event, "x-forwarded-host") || getRequestHeader(event, "host") || "localhost"
    const proto =
      getRequestHeader(event, "x-forwarded-proto") ||
      (host.includes("localhost") ? "http" : "https")
    const pathname = (event as any).path?.split("?")[0] || "/api/auth/google"
    const redirectUri = `${proto}://${host}${pathname}`

    const query = getQuery(event)

    // Step 1: Redirect to Google OAuth authorization endpoint
    if (!query.code) {
      const state = await beginOAuthState(event, "google")
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth")
      authUrl.searchParams.set("client_id", clientId)
      authUrl.searchParams.set("redirect_uri", redirectUri)
      authUrl.searchParams.set("response_type", "code")
      authUrl.searchParams.set("scope", "openid email profile")
      authUrl.searchParams.set("access_type", "offline")
      authUrl.searchParams.set("prompt", "select_account")
      authUrl.searchParams.set("state", state)

      return sendRedirect(event, authUrl.toString())
    }

    // Step 2: Verify OAuth CSRF state, then exchange code and fetch user info
    try {
      const stateValid = await consumeOAuthState(
        event,
        "google",
        typeof query.state === "string" ? query.state : undefined,
      )
      if (!stateValid) {
        throw createError({
          statusCode: 403,
          statusMessage: "Forbidden",
          message: "Invalid or expired OAuth state parameter.",
        })
      }

      const fetchFn = (globalThis as any).$fetch || fetch
      const tokenRes: any = await fetchFn("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code: String(query.code),
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }).toString(),
      })

      const userRes: any = await fetchFn("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${tokenRes.access_token}` },
      })

      const payload: OAuthSuccessPayload<OAuthGoogleUser> = {
        user: {
          sub: userRes.sub,
          email: userRes.email,
          email_verified: Boolean(userRes.email_verified),
          name: userRes.name || `${userRes.given_name || ""} ${userRes.family_name || ""}`.trim(),
          picture: userRes.picture,
          given_name: userRes.given_name,
          family_name: userRes.family_name,
        },
        tokens: tokenRes,
      }

      return await options.onSuccess(event, payload)
    } catch (error) {
      if (options.onError) {
        return await options.onError(event, error)
      }
      throw createError({
        statusCode: 401,
        statusMessage: "Unauthorized",
        message: "Google authentication failed",
        data: error,
      })
    }
  })
}

// Attach to globalThis for dynamic lookups in [provider].ts
;(globalThis as any).defineOAuthGoogleEventHandler = defineOAuthGoogleEventHandler
