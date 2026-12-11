/**
 * @file Middleware/tracker.ts Auto-pageview tracking middleware. Registered when
 *   `analytics.autoTrack !== false`. Fires trackPageview() in the background after every non-API
 *   SSR request.
 */

import { defineEventHandler } from "nuxt/server"

import { trackPageview } from "../utils/tracker"

export default defineEventHandler((event) => {
  const url: string = (event as any).node?.req?.url || ""

  // Skip API routes, _nuxt assets, and static asset extensions
  if (
    url.startsWith("/api/") ||
    url.startsWith("/_nuxt/") ||
    url.startsWith("/__nuxt") ||
    /\.(js|mjs|css|png|jpg|jpeg|gif|svg|webp|ico|woff|woff2|ttf|eot|map|json|txt|xml)($|\?)/i.test(
      url,
    )
  ) {
    return
  }

  // Fire-and-forget: never await, never block
  void Promise.resolve().then(() => trackPageview(event))
})
