/**
 * @file Middleware/tenancy.ts Edge Multi-Tenancy Middleware. Resolves the active tenant for every
 *   incoming request and attaches it to `event.context.tenant`.
 */

import { defineEventHandler } from "nuxt/server"

import { resolveTenant } from "../utils/tenant"

export default defineEventHandler(async (event) => {
  const url: string = (event as any).path || (event as any).node?.req?.url || ""

  // Skip static assets
  if (url.startsWith("/_nuxt/") || url.startsWith("/__nuxt")) {
    return
  }

  await resolveTenant(event)
})
