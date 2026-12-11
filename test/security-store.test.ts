import { describe, it, expect, vi } from "vite-plus/test"

// Must mock virtual modules before any server imports
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import {
  getDevSecurityStore,
  recordSecurityEvent,
  banIpAddress,
  unbanIpAddress,
  isIpBanned,
} from "../src/runtime/server/utils/security-store"

// ── Helper to get a fresh store state reference ───────────────────────────────
function store() {
  return getDevSecurityStore()
}

describe("security-store", () => {
  describe("getDevSecurityStore()", () => {
    it("returns a store object with expected shape", () => {
      const s = store()
      expect(s).toHaveProperty("events")
      expect(s).toHaveProperty("bannedIps")
      expect(s).toHaveProperty("botScoreStats")
      expect(Array.isArray(s.events)).toBe(true)
      expect(s.bannedIps instanceof Set).toBe(true)
    })

    it("seeds 3 sample events on first access", () => {
      const s = store()
      // May have more events if tests ran in sequence; at minimum 3 seeded ones
      expect(s.events.length).toBeGreaterThanOrEqual(3)
    })

    it("seeds 1 banned IP (198.51.100.42)", () => {
      const s = store()
      expect(s.bannedIps.has("198.51.100.42")).toBe(true)
    })

    it("seeds botScoreStats with expected shape", () => {
      const s = store()
      expect(s.botScoreStats).toMatchObject({
        totalEvaluated: expect.any(Number),
        automatedBlocked: expect.any(Number),
        verifiedBots: expect.any(Number),
        turnstileChallenged: expect.any(Number),
      })
    })
  })

  describe("recordSecurityEvent()", () => {
    it("prepends a new event to the events array", () => {
      const before = store().events.length
      recordSecurityEvent({
        type: "ratelimit",
        ip: "10.0.0.1",
        path: "/api/test",
        action: "blocked",
        details: { bucket: "test-bucket" },
      })
      const after = store().events.length
      expect(after).toBeGreaterThan(before)
      // Most recent event is first
      expect(store().events[0].ip).toBe("10.0.0.1")
    })

    it("assigns a unique id and timestamp to each event", () => {
      recordSecurityEvent({
        type: "turnstile",
        ip: "10.0.0.2",
        path: "/api/check",
        action: "challenged",
        details: {},
      })
      const ev = store().events[0]
      expect(ev.id).toBeTruthy()
      expect(typeof ev.timestamp).toBe("number")
    })

    it("caps the events array at 200 entries", () => {
      // Record enough events to exceed 200
      for (let i = 0; i < 210; i++) {
        recordSecurityEvent({
          type: "bot",
          ip: `10.1.${Math.floor(i / 256)}.${i % 256}`,
          path: "/api/flood",
          action: "blocked",
          details: { score: i },
        })
      }
      expect(store().events.length).toBeLessThanOrEqual(200)
    })
  })

  describe("banIpAddress()", () => {
    it("adds the IP to bannedIps set", () => {
      const testIp = "192.168.99.1"
      banIpAddress(testIp)
      expect(store().bannedIps.has(testIp)).toBe(true)
    })

    it("records a 'ban' event in the events array", () => {
      const testIp = "192.168.99.2"
      banIpAddress(testIp)
      const banEvent = store().events.find((e) => e.type === "ban" && e.ip === testIp)
      expect(banEvent).toBeDefined()
    })

    it("is idempotent — banning the same IP twice does not duplicate bannedIps", () => {
      const testIp = "192.168.99.3"
      banIpAddress(testIp)
      banIpAddress(testIp)
      // A Set cannot have duplicates; size stays the same
      let count = 0
      store().bannedIps.forEach((ip) => {
        if (ip === testIp) count++
      })
      expect(count).toBe(1)
    })
  })

  describe("unbanIpAddress()", () => {
    it("removes the IP from bannedIps and returns true", () => {
      const testIp = "172.16.0.1"
      banIpAddress(testIp)
      expect(store().bannedIps.has(testIp)).toBe(true)

      const result = unbanIpAddress(testIp)
      expect(result).toBe(true)
      expect(store().bannedIps.has(testIp)).toBe(false)
    })

    it("returns false for an IP that is not banned", () => {
      const result = unbanIpAddress("not.banned.ip.here")
      expect(result).toBe(false)
    })
  })

  describe("isIpBanned()", () => {
    it("returns true for a banned IP", () => {
      const testIp = "172.16.0.99"
      banIpAddress(testIp)
      expect(isIpBanned(testIp)).toBe(true)
    })

    it("returns false for an unknown IP", () => {
      expect(isIpBanned("255.255.255.0")).toBe(false)
    })

    it("returns false after unban", () => {
      const testIp = "172.16.1.1"
      banIpAddress(testIp)
      unbanIpAddress(testIp)
      expect(isIpBanned(testIp)).toBe(false)
    })
  })
})
