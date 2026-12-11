import { createError, defineEventHandler, type RequestEvent } from "nuxt/server"

import { getAuthSession } from "./session"

export interface AuthGateOptions {
  exemptExact?: string[]
  exemptPrefixes?: string[]
}

/**
 * Creates a server middleware handler that enforces an authenticated session user on all `/api/*`
 * requests except configured `exemptExact` and `exemptPrefixes`.
 */
export function defineAuthGate(options: AuthGateOptions = {}) {
  const exemptExact = new Set(options.exemptExact)
  const exemptPrefixes = options.exemptPrefixes ?? []

  return defineEventHandler(async (event: RequestEvent) => {
    const rawUrl = event.req?.url || (event as any).path || "/"
    let pathname = rawUrl
    try {
      pathname = rawUrl.startsWith("http") ? new URL(rawUrl).pathname : rawUrl.split("?")[0] || "/"
    } catch {
      pathname = "/"
    }

    if (!pathname.startsWith("/api/")) return
    if (exemptExact.has(pathname)) return
    if (exemptPrefixes.some((prefix) => pathname.startsWith(prefix))) return

    const session = await getAuthSession(event).catch(() => null)
    if (!session?.user?.id) {
      throw createError({
        statusCode: 401,
        statusMessage: "Unauthorized",
      })
    }
  })
}
