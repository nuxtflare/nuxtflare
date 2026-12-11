/**
 * In-memory telemetry and security event store for local development. Tracks rate limit buckets,
 * blocked requests, Turnstile challenges, and bot scores.
 */

export interface SecurityEvent {
  id: string
  timestamp: number
  type: "ratelimit" | "bot" | "turnstile" | "ban"
  ip: string
  path: string
  action: "blocked" | "challenged" | "allowed"
  details: Record<string, any>
}

export interface RateLimitBucket {
  key: string
  ip: string
  path?: string
  hits: number
  limit: number
  remaining: number
  resetAt: number
  isBlocked: boolean
}

export interface SecurityStoreState {
  events: SecurityEvent[]
  bannedIps: Set<string>
  botScoreStats: {
    totalEvaluated: number
    automatedBlocked: number
    verifiedBots: number
    turnstileChallenged: number
  }
}

const GLOBAL_SECURITY_KEY = "__flare_dev_mock_security_store__"

export function getDevSecurityStore(): SecurityStoreState {
  const g = globalThis as any
  if (!g[GLOBAL_SECURITY_KEY]) {
    const now = Date.now()
    g[GLOBAL_SECURITY_KEY] = {
      events: [
        {
          id: "sec_1",
          timestamp: now - 1000 * 60 * 12,
          type: "ratelimit",
          ip: "198.51.100.42",
          path: "/api/auth/login",
          action: "blocked",
          details: { hits: 25, limit: 10, window: "1m", reason: "Exceeded max login attempts" },
        },
        {
          id: "sec_2",
          timestamp: now - 1000 * 60 * 8,
          type: "turnstile",
          ip: "203.0.113.19",
          path: "/api/newsletter/subscribe",
          action: "challenged",
          details: { outcome: "failed", botScore: 12, errorCodes: ["invalid-input-response"] },
        },
        {
          id: "sec_3",
          timestamp: now - 1000 * 60 * 4,
          type: "bot",
          ip: "192.0.2.77",
          path: "/checkout",
          action: "blocked",
          details: { userAgent: "HeadlessChrome/124.0", botScore: 5, verifiedBot: false },
        },
      ],
      bannedIps: new Set<string>(["198.51.100.42"]),
      botScoreStats: {
        totalEvaluated: 1420,
        automatedBlocked: 84,
        verifiedBots: 12,
        turnstileChallenged: 45,
      },
    }
  }
  return g[GLOBAL_SECURITY_KEY]
}

export function recordSecurityEvent(event: Omit<SecurityEvent, "id" | "timestamp">): SecurityEvent {
  const store = getDevSecurityStore()
  const secEvent: SecurityEvent = {
    ...event,
    id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
  }
  store.events.unshift(secEvent)
  if (store.events.length > 200) {
    store.events.pop()
  }
  return secEvent
}

export function banIpAddress(ip: string): void {
  const store = getDevSecurityStore()
  store.bannedIps.add(ip)
  recordSecurityEvent({
    type: "ban",
    ip,
    path: "*",
    action: "blocked",
    details: { reason: "Manual operator ban" },
  })
}

export function unbanIpAddress(ip: string): boolean {
  const store = getDevSecurityStore()
  return store.bannedIps.delete(ip)
}

export function isIpBanned(ip: string): boolean {
  const store = getDevSecurityStore()
  return store.bannedIps.has(ip)
}
