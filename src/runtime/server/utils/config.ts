import { useRuntimeConfig, type RequestEvent } from "nuxt/server"

import type {
  AuthOptions,
  BlobOptions,
  CommentsOptions,
  AppRateLimitOptions,
  RealtimeOptions,
  MailOptions,
  AnalyticsOptions,
  MultitenantOptions,
} from "../../../types"

export interface NuxtFlareRuntimeConfig {
  auth: AuthOptions
  blob: BlobOptions
  storage: BlobOptions
  comments: CommentsOptions
  ratelimit: AppRateLimitOptions
  realtime: RealtimeOptions
  mail: MailOptions
  analytics: AnalyticsOptions
  multitenant: MultitenantOptions
  agents: Record<string, any>
  jobs: Record<string, any>
  [key: string]: any
}

/**
 * Returns strongly-typed NuxtFlare server runtime configuration without requiring manual `as any`
 * casting.
 */
export function getNuxtFlareConfig(event?: RequestEvent): NuxtFlareRuntimeConfig {
  let rc: any
  try {
    rc = (useRuntimeConfig as any)(event)
  } catch {
    rc = undefined
  }
  if (!rc || !rc.flare) {
    rc = (globalThis as any).__NUXT_RUNTIME_CONFIG__ || rc || {}
  }
  const q = (event as any)?.context?.flare || rc?.flare || {}
  return {
    auth: q.auth || {},
    blob: q.blob || q.storage || {},
    storage: q.storage || q.blob || {},
    comments: q.comments || {},
    ratelimit: q.ratelimit || {},
    realtime: q.realtime || {},
    mail: q.mail || {},
    analytics: q.analytics || {},
    multitenant: q.multitenant || {},
    agents: q.agents || {},
    jobs: q.jobs || {},
    ...q,
  }
}

/** Alias for getNuxtFlareConfig */
export const useNuxtFlareConfig = getNuxtFlareConfig

let _ephemeralDevSecret: string | undefined

function getEphemeralDevSecret(): string {
  if (!_ephemeralDevSecret) {
    _ephemeralDevSecret =
      "flare_dev_" + Math.random().toString(36).slice(2) + Date.now().toString(36)
    console.warn(
      "[flare] Warning: No NUXT_APP_SECRET configured. Using ephemeral in-memory key for token signing.",
    )
  }
  return _ephemeralDevSecret
}

/**
 * Returns the application secret (NUXT_APP_SECRET) from runtime config or Cloudflare bindings. Used
 * for HMAC signing where we need a root secret key.
 */
export function getSessionSecret(event?: RequestEvent, fallback?: string): string {
  let rc: any
  try {
    rc = (useRuntimeConfig as any)(event)
  } catch {
    rc = undefined
  }

  const env = (event as any)?.context?.cloudflare?.env || (globalThis as any).__flare_env__ || {}

  const secret =
    env.NUXT_SESSION_PASSWORD ||
    env.NUXT_APP_SECRET ||
    env.APP_SECRET ||
    rc?.session?.password ||
    rc?.appSecret ||
    (globalThis as any).__NUXT_RUNTIME_CONFIG__?.appSecret ||
    (globalThis as any).process?.env?.NUXT_SESSION_PASSWORD ||
    (globalThis as any).process?.env?.NUXT_APP_SECRET

  const isDevOrTest = Boolean(
    (import.meta as any).dev ||
    (globalThis as any).process?.env?.NODE_ENV === "development" ||
    (globalThis as any).process?.env?.NODE_ENV === "test" ||
    env.NODE_ENV === "development",
  )

  if (secret) {
    if (!isDevOrTest && String(secret).length < 32) {
      throw new Error(
        "[flare] Weak session secret: NUXT_SESSION_PASSWORD / NUXT_APP_SECRET must be at least 32 characters in production.",
      )
    }
    return secret
  }

  if (fallback && fallback !== "flare-storage-secret-key-salt") {
    return fallback
  }

  if (!isDevOrTest) {
    throw new Error(
      "[flare] Missing required secret: NUXT_APP_SECRET must be configured in production for secure token and signature generation.",
    )
  }

  return getEphemeralDevSecret()
}
