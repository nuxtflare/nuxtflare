import { createError, type RequestEvent } from "nuxt/server"

import { timingSafeEqualString } from "../crypto"

/**
 * Verifies that an incoming request carries a valid `Authorization: Bearer <FLARE_CLOUD_SECRET>`
 * header matching the Worker's configured `FLARE_CLOUD_SECRET` environment secret.
 *
 * Always fails closed (throws 401) if `FLARE_CLOUD_SECRET` is not configured.
 */
export function verifyCloudSecret(event: RequestEvent): void {
  const cfEnv = (event.context as any)?.cloudflare?.env as Record<string, unknown> | undefined
  const expected =
    (typeof cfEnv?.FLARE_CLOUD_SECRET === "string" && cfEnv.FLARE_CLOUD_SECRET) ||
    (typeof process !== "undefined" && process.env?.FLARE_CLOUD_SECRET) ||
    ""

  if (!expected) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "[flare] FLARE_CLOUD_SECRET is not configured on this Worker.",
    })
  }

  const ev = event as any
  const authHeader =
    ev.req?.headers?.get?.("authorization") ||
    ev.headers?.get?.("authorization") ||
    ev.node?.req?.headers?.authorization ||
    ""
  const token =
    typeof authHeader === "string" && authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : ""

  if (!token || !timingSafeEqualString(token, expected)) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "[flare] Invalid FLARE_CLOUD_SECRET token.",
    })
  }
}
