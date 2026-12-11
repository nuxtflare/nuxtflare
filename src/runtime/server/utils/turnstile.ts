import { getRequestHeader, createError, type RequestEvent } from "nuxt/server"

import { getNuxtFlareConfig } from "./config"

export interface TurnstileVerificationResult {
  success: boolean
  errorCodes?: string[]
  challengeTs?: string
  hostname?: string
  action?: string
  cdata?: string
}

/**
 * Validates a Cloudflare Turnstile token using Cloudflare's siteverify API. Reads secret key from
 * NUXT_TURNSTILE_SECRET_KEY, TURNSTILE_SECRET_KEY, or flare.auth.turnstile.secretKey.
 *
 * @example
 *   ;```ts
 *   const result = await verifyTurnstileToken(event, token)
 *   if (!result.success) {
 *     // verification failed
 *   }
 *   ```
 */
export async function verifyTurnstileToken(
  event: RequestEvent,
  token?: string,
  remoteIp?: string,
): Promise<TurnstileVerificationResult> {
  const resolvedToken =
    token ||
    getRequestHeader(event, "cf-turnstile-response") ||
    getRequestHeader(event, "x-turnstile-token")

  if (!resolvedToken) {
    return {
      success: false,
      errorCodes: ["missing-input-response"],
    }
  }

  // Always pass Cloudflare's dummy test token in development
  if (resolvedToken === "XXXX.DUMMY.TOKEN.XXXX") {
    return { success: true }
  }

  const authConfig = getNuxtFlareConfig(event).auth || {}
  const turnstileConfig = typeof authConfig.turnstile === "object" ? authConfig.turnstile : {}

  const cfEnv = (event as any)?.context?.cloudflare?.env
  const secretKey =
    cfEnv?.NUXT_TURNSTILE_SECRET_KEY ||
    cfEnv?.TURNSTILE_SECRET_KEY ||
    (globalThis as any).process?.env?.NUXT_TURNSTILE_SECRET_KEY ||
    (globalThis as any).process?.env?.TURNSTILE_SECRET_KEY ||
    turnstileConfig.secretKey

  if (!secretKey) {
    // Only bypass in explicit development mode. On Cloudflare Workers NODE_ENV is undefined in production,
    // so checking !== "production" caused dev bypass to be permanently enabled in production.
    const isDev = Boolean(
      (import.meta as any).dev ||
      (globalThis as any).process?.env?.NODE_ENV === "development" ||
      (globalThis as any).process?.env?.NODE_ENV === "test" ||
      cfEnv?.NODE_ENV === "development",
    )
    if (isDev) {
      console.warn(
        "[flare:turnstile] NUXT_TURNSTILE_SECRET_KEY is not set. Allowing request in development mode.",
      )
      return { success: true }
    }
    return {
      success: false,
      errorCodes: ["missing-secret-key"],
    }
  }

  const ip =
    remoteIp ||
    getRequestHeader(event, "cf-connecting-ip") ||
    getRequestHeader(event, "x-forwarded-for")?.split(",")[0]?.trim()

  const formData = new FormData()
  formData.append("secret", secretKey)
  formData.append("response", resolvedToken)
  if (ip) {
    formData.append("remoteip", ip)
  }

  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: formData,
      signal: AbortSignal.timeout(8000),
    })

    const outcome = (await res.json()) as any
    return {
      success: Boolean(outcome.success),
      errorCodes: outcome["error-codes"],
      challengeTs: outcome.challenge_ts,
      hostname: outcome.hostname,
      action: outcome.action,
      cdata: outcome.cdata,
    }
  } catch (err: any) {
    console.error("[flare:turnstile] Verification network error:", err.message)
    return {
      success: false,
      errorCodes: ["internal-error"],
    }
  }
}

/**
 * Enforces Cloudflare Turnstile verification. Throws 403 Forbidden if invalid.
 *
 * @example
 *   ;```ts
 *   await requireTurnstile(event)
 *   ```
 */
export async function requireTurnstile(event: RequestEvent, token?: string): Promise<void> {
  const result = await verifyTurnstileToken(event, token)
  if (!result.success) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Turnstile bot verification failed. Please complete the security challenge.",
      data: { errorCodes: result.errorCodes },
    })
  }
}
