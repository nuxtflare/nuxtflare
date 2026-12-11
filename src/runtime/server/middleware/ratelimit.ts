import { defineEventHandler, getRequestURL, type RequestEvent } from "nuxt/server"

import { getNuxtFlareConfig } from "../utils/config"
import { assertRateLimit, getClientIp } from "../utils/ratelimit"

// Fix #13: Cache compiled RegExps at module level to avoid re-compiling on every request.
const _routeRegexCache = new Map<string, RegExp>()

function getOrCompileRouteRegex(pattern: string): RegExp {
  if (_routeRegexCache.has(pattern)) return _routeRegexCache.get(pattern)!
  const regexStr =
    "^" +
    pattern
      .replace(/:[a-zA-Z0-9_]+/g, "[^/]+")
      .replace(/\/\*\*/g, "(/.*)?")
      .replace(/\/\*/g, "/[^/]+") +
    "$"
  const regex = new RegExp(regexStr)
  _routeRegexCache.set(pattern, regex)
  return regex
}

function matchRouteRule(
  path: string,
  rules: Record<string, any>,
): { pattern: string; rule: any } | null {
  for (const [pattern, rule] of Object.entries(rules)) {
    if (!rule) continue
    if (getOrCompileRouteRegex(pattern).test(path)) {
      return { pattern, rule }
    }
  }
  return null
}

export default defineEventHandler(async (event: RequestEvent) => {
  const ratelimitConfig = getNuxtFlareConfig(event).ratelimit

  if (!ratelimitConfig || ratelimitConfig.enabled === false) {
    return
  }

  const clientIp = getClientIp(event)

  // Check IP whitelist
  if (Array.isArray(ratelimitConfig.ipWhitelist) && ratelimitConfig.ipWhitelist.length > 0) {
    if (ratelimitConfig.ipWhitelist.includes(clientIp)) {
      return
    }
  }

  let pathname = "/"
  try {
    pathname = getRequestURL(event).pathname
  } catch {
    pathname = (event as any).path || "/"
  }

  const rules = ratelimitConfig.rules || {}
  const matched = matchRouteRule(pathname, rules)

  if (matched) {
    const key = matched.rule.key
      ? `${matched.rule.key}:${clientIp}`
      : `rule:${matched.pattern}:${clientIp}`

    await assertRateLimit(event, {
      max: matched.rule.max ?? ratelimitConfig.max ?? 100,
      window: matched.rule.window ?? ratelimitConfig.window ?? "1m",
      key,
      backend: ratelimitConfig.backend,
    })
    return
  }

  if (ratelimitConfig.global && ratelimitConfig.max) {
    await assertRateLimit(event, {
      max: ratelimitConfig.max,
      window: ratelimitConfig.window ?? "1m",
      key: `global:${clientIp}`,
      backend: ratelimitConfig.backend,
    })
  }
})
