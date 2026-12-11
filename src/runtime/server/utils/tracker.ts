/**
 * @file Tracker.ts Tier 2 Analytics — structured event tracking helpers backed by Cloudflare
 *   Analytics Engine. Wraps the raw `cf.analytics` binding with fixed blob/double schema for
 *   consistent querying. Schema (fixed slots): blobs[0] — event type: "pageview" | custom name
 *   blobs[1] — path blobs[2] — referrer blobs[3] — country (from CF-IPCountry header) blobs[4] —
 *   device type: "mobile" | "desktop" | "bot" blobs[5] — user agent (truncated to 256 chars)
 *   blobs[6] — privacy-safe session ID (SHA-256 of IP + UA, base36, no PII stored) blobs[7] —
 *   authenticated user ID (if available) doubles[0] — response time ms (0 if not known) doubles[1]
 *   — HTTP status code (0 if not applicable) indexes[0] — site ID / hostname for multi-site
 *   filtering
 */

import type { RequestEvent } from "nuxt/server"

import { getAnalyticsBinding } from "../../analytics"
import { getNuxtFlareConfig } from "./config"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TrackPageviewOptions {
  /** Override the path (defaults to event URL path). */
  path?: string
  /** Override the referrer (defaults to Referer header). */
  referrer?: string
  /** Authenticated user ID to associate with this pageview. */
  userId?: string
  /** Response time in milliseconds. */
  responseTime?: number
  /** HTTP status code. */
  status?: number
  /** Override the site ID (defaults to runtimeConfig or hostname). */
  siteId?: string
  /** CF AE binding name override. */
  binding?: string
}

export interface TrackEventOptions {
  /** Key-value metadata attached as additional blob data (serialised as JSON in blobs[8]). */
  meta?: Record<string, string | number | boolean>
  /** Authenticated user ID. */
  userId?: string
  /** Site ID. */
  siteId?: string
  /** CF AE binding name override. */
  binding?: string
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Produces a privacy-safe session fingerprint from IP + UA using the Web Crypto API (no Node.js
 * flag required on Cloudflare Workers). We store only the first 16 chars of the base64url-encoded
 * SHA-256 — no raw IP or UA is retained.
 */
async function buildSessionId(ip: string, ua: string): Promise<string> {
  const data = new TextEncoder().encode(`${ip}|${ua}`)
  const hashBuffer = await crypto.subtle.digest("SHA-256", data)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  const base64url = btoa(String.fromCharCode(...hashArray))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
  return base64url.slice(0, 16)
}

/** Classify device type from User-Agent string. */
function detectDevice(ua: string): "mobile" | "desktop" | "bot" {
  const lc = ua.toLowerCase()
  if (/bot|crawl|spider|slurp|facebookexternalhit|twitterbot|whatsapp|linkedinbot/i.test(lc))
    return "bot"
  if (/mobile|android|iphone|ipad|ipod|blackberry|windows phone/i.test(lc)) return "mobile"
  return "desktop"
}

/** Extract the path from a full URL string. */
function extractPath(url: string): string {
  try {
    return new URL(url).pathname
  } catch {
    return url.split("?")[0] || "/"
  }
}

/** Resolve the site ID from runtimeConfig or fall back to tenant/hostname. */
function resolveSiteId(event: RequestEvent, override?: string): string {
  if (override) return override
  try {
    const configured = getNuxtFlareConfig(event).analytics?.siteId
    if (configured) return configured
  } catch {
    // ignore
  }
  const tenantId = (event as any).context?.tenant?.id || (event as any).context?.tenant?.slug
  if (tenantId) return `tenant_${tenantId}`
  return (event as any).node?.req?.headers?.host || "unknown"
}

/** Resolve CF AE binding name from runtimeConfig or default. */
function resolveAnalyticsBinding(event: RequestEvent, override?: string): string {
  if (override) return override
  try {
    return getNuxtFlareConfig(event).analytics?.binding || "ANALYTICS"
  } catch {
    return "ANALYTICS"
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Track a pageview event against the Cloudflare Analytics Engine. Safe to call fire-and-forget —
 * never throws or blocks response.
 *
 * @param event H3 request event
 * @param options Optional tracking overrides
 */
export async function trackPageview(
  event: RequestEvent,
  options: TrackPageviewOptions = {},
): Promise<void> {
  try {
    const req = (event as any).node?.req
    const headers: Record<string, string | string[] | undefined> = req?.headers || {}
    const getHeader = (name: string): string =>
      (Array.isArray(headers[name]) ? headers[name][0] : headers[name]) || ""

    const ua = getHeader("user-agent").slice(0, 256)
    const ip =
      getHeader("cf-connecting-ip") ||
      getHeader("x-forwarded-for").split(",")[0].trim() ||
      req?.socket?.remoteAddress ||
      "unknown"
    const country = getHeader("cf-ipcountry") || "XX"
    const referrer = options.referrer ?? getHeader("referer")
    const path = options.path ?? extractPath((req?.url as string) || "/")
    const device = detectDevice(ua)
    const sessionId = await buildSessionId(ip, ua)
    const siteId = resolveSiteId(event, options.siteId)
    const bindingName = resolveAnalyticsBinding(event, options.binding)

    const ae = getAnalyticsBinding(bindingName, event as any)
    ae.writeDataPoint({
      blobs: [
        "pageview", // [0] event type
        path, // [1] path
        referrer, // [2] referrer
        country, // [3] country
        device, // [4] device
        ua, // [5] user agent
        sessionId, // [6] session fingerprint
        options.userId || "", // [7] user ID
      ],
      doubles: [
        options.responseTime ?? 0, // [0] response time ms
        options.status ?? 0, // [1] HTTP status code
      ],
      indexes: [siteId], // [0] site ID
    })
  } catch {
    // Analytics tracking is non-critical — never propagate errors
  }
}

/**
 * Track a named custom business event against the Cloudflare Analytics Engine. Safe to call
 * fire-and-forget — never throws or blocks response.
 *
 * @param event H3 request event
 * @param name Event name (e.g. "signup", "checkout", "upgrade")
 * @param options Optional metadata and overrides
 */
export async function trackEvent(
  event: RequestEvent,
  name: string,
  options: TrackEventOptions = {},
): Promise<void> {
  try {
    const req = (event as any).node?.req
    const headers: Record<string, string | string[] | undefined> = req?.headers || {}
    const getHeader = (h: string): string =>
      (Array.isArray(headers[h]) ? headers[h][0] : headers[h]) || ""

    const ua = getHeader("user-agent").slice(0, 256)
    const ip =
      getHeader("cf-connecting-ip") ||
      getHeader("x-forwarded-for").split(",")[0].trim() ||
      "unknown"
    const country = getHeader("cf-ipcountry") || "XX"
    const path = extractPath((req?.url as string) || "/")
    const device = detectDevice(ua)
    const sessionId = await buildSessionId(ip, ua)
    const siteId = resolveSiteId(event, options.siteId)
    const bindingName = resolveAnalyticsBinding(event, options.binding)
    const metaJson = options.meta ? JSON.stringify(options.meta).slice(0, 512) : ""

    const ae = getAnalyticsBinding(bindingName, event as any)
    ae.writeDataPoint({
      blobs: [
        name, // [0] event type / name
        path, // [1] path where event occurred
        "", // [2] referrer (n/a for events)
        country, // [3] country
        device, // [4] device
        ua, // [5] user agent
        sessionId, // [6] session fingerprint
        options.userId || "", // [7] user ID
        metaJson, // [8] metadata JSON
      ],
      doubles: [
        0, // [0] response time (n/a)
        0, // [1] status code (n/a)
      ],
      indexes: [siteId],
    })
  } catch {
    // Analytics tracking is non-critical — never propagate errors
  }
}

export interface UseTrackerReturn {
  trackPageview: (options?: TrackPageviewOptions) => Promise<void>
  trackEvent: (name: string, options?: TrackEventOptions) => Promise<void>
}

/**
 * Returns a tracker instance bound to the current H3 event. Useful when you want to call
 * `trackPageview` / `trackEvent` multiple times without passing the event every time.
 *
 * @example
 *   ;```ts
 *   const tracker = useTracker(event)
 *   tracker.trackPageview()
 *   tracker.trackEvent("signup", { meta: { plan: "pro" } })
 *   ```
 */
export function useTracker(event: RequestEvent): UseTrackerReturn {
  return {
    /** Track a pageview for the current request. */
    trackPageview: (options: TrackPageviewOptions = {}) => trackPageview(event, options),
    /** Track a custom named event. */
    trackEvent: (name: string, options: TrackEventOptions = {}) => trackEvent(event, name, options),
  }
}
