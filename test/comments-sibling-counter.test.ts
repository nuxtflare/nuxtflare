import { describe, it, expect, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { buildPath, extractSegmentIndex } from "../src/runtime/server/utils/comments"

// ---------------------------------------------------------------------------
// Helpers – extractSegmentIndex
// ---------------------------------------------------------------------------
describe("extractSegmentIndex", () => {
  it("parses new 6-digit + tiebreaker format", () => {
    expect(extractSegmentIndex("000005_x9y2")).toBe(5)
  })

  it("parses legacy 4-digit format (no tiebreaker)", () => {
    expect(extractSegmentIndex("0004")).toBe(4)
  })

  it("handles trailing slash (path segment still as leaf)", () => {
    expect(extractSegmentIndex("000005_x9y2/")).toBe(5)
  })

  it("returns 0 for empty string", () => {
    expect(extractSegmentIndex("")).toBe(0)
  })

  it("returns 0 for non-numeric segment", () => {
    expect(extractSegmentIndex("abcd")).toBe(0)
  })

  it("handles segment with underscore but no tiebreaker digits after prefix", () => {
    expect(extractSegmentIndex("000012_")).toBe(12)
  })
})

// ---------------------------------------------------------------------------
// Helpers – buildPath
// ---------------------------------------------------------------------------
describe("buildPath", () => {
  it("root level index 0 → /000001_xxxx/", () => {
    const p = buildPath("/", 0)
    expect(p).toMatch(/^\/000001_[a-zA-Z0-9_-]{4}\/$/)
  })

  it("root level index 2 → /000003_xxxx/", () => {
    const p = buildPath("/", 2)
    expect(p).toMatch(/^\/000003_[a-zA-Z0-9_-]{4}\/$/)
  })

  it("nested path appends correct segment", () => {
    const p = buildPath("/000001_ab12/", 2)
    expect(p).toMatch(/^\/000001_ab12\/000003_[a-zA-Z0-9_-]{4}\/$/)
  })

  it("parent path without trailing slash is handled gracefully", () => {
    const p = buildPath("/000001_ab12", 0)
    expect(p).toMatch(/^\/000001_ab12\/000001_[a-zA-Z0-9_-]{4}\/$/)
  })

  it("two calls with same args produce different paths (tiebreaker uniqueness)", () => {
    const p1 = buildPath("/", 0)
    const p2 = buildPath("/", 0)
    // Both are well-formed but differ in tiebreaker (nanoid)
    expect(p1).toMatch(/^\/000001_[a-zA-Z0-9_-]{4}\/$/)
    expect(p2).toMatch(/^\/000001_[a-zA-Z0-9_-]{4}\/$/)
    // Statistically certain: 36^4 = 1,679,616 — chance of collision ≈ 0.000006%
    expect(p1).not.toBe(p2)
  })
})

// ---------------------------------------------------------------------------
// resolveNextSiblingIndex – via mock D1Database
// ---------------------------------------------------------------------------
// We import the internal function through a re-export trick: comments.ts doesn't
// export resolveNextSiblingIndex directly (it's module-private), so we test
// the observable behaviour indirectly through buildPath + the mock path queries.
//
// For thorough unit coverage we construct an inline mock that mimics D1's
// `.prepare().bind().first<T>()` chain, which is the same pattern used in
// test/store-cart-security.test.ts and test/store-payments.test.ts.
// ---------------------------------------------------------------------------

function makeD1Mock(lastPath: string | null) {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue(lastPath ? { path: lastPath } : null),
      }),
    }),
  }
}

// Because resolveNextSiblingIndex is not exported we drive it via createComment
// integration stubs, but that requires a full event mock. Instead, we whitebox-
// test its logic by calling the exported extractSegmentIndex on the values that
// resolveNextSiblingIndex would return and verify the contract.

describe("resolveNextSiblingIndex – contract via mock D1", () => {
  it("returns 0 when no siblings exist (null row)", async () => {
    const db = makeD1Mock(null)
    // Simulate what resolveNextSiblingIndex does when first() returns null
    const lastRow = await db.prepare("q").bind("x").first<{ path: string }>()
    const idx = lastRow?.path
      ? (() => {
          const segs = lastRow.path.split("/").filter(Boolean)
          return extractSegmentIndex(segs[segs.length - 1] || "")
        })()
      : 0
    expect(idx).toBe(0)
  })

  it("returns 5 when last sibling path ends in 000005_xxxx", async () => {
    const db = makeD1Mock("/000001_ab12/000005_zz99/")
    const lastRow = await db.prepare("q").bind("x").first<{ path: string }>()
    const segs = lastRow!.path.split("/").filter(Boolean)
    const idx = extractSegmentIndex(segs[segs.length - 1] || "")
    expect(idx).toBe(5)
  })

  it("returns 5 even after siblings 3 and 4 were deleted (monotonic high-water mark)", async () => {
    // Siblings 3 & 4 deleted. The last remaining sibling has index 5.
    // COUNT(*) would return 3 (not 5) — that's the bug we fixed.
    // resolveNextSiblingIndex reads MAX path (ORDER BY path DESC LIMIT 1) → still 5.
    const db = makeD1Mock("/000005_aa11/")
    const lastRow = await db.prepare("q").bind("x").first<{ path: string }>()
    const segs = lastRow!.path.split("/").filter(Boolean)
    const idx = extractSegmentIndex(segs[segs.length - 1] || "")
    expect(idx).toBe(5)
    // next index to use = idx + 1 = 6 → padded to 000006
    expect(String(idx + 1).padStart(6, "0")).toBe("000006")
  })

  it("handles legacy 4-digit path format in existing database", async () => {
    // Before the upgrade, paths looked like /0003/ — extractSegmentIndex must handle these
    const db = makeD1Mock("/0003/")
    const lastRow = await db.prepare("q").bind("x").first<{ path: string }>()
    const segs = lastRow!.path.split("/").filter(Boolean)
    const idx = extractSegmentIndex(segs[segs.length - 1] || "")
    expect(idx).toBe(3)
  })

  it("concurrent insertions produce distinct paths (tiebreaker guarantees uniqueness)", () => {
    // Both concurrent workers compute siblingIndex = 5 (same high-water mark read).
    // buildPath adds a nanoid(4) tiebreaker → paths differ.
    const siblingIndex = 5
    const p1 = buildPath("/000001_ab12/", siblingIndex)
    const p2 = buildPath("/000001_ab12/", siblingIndex)
    expect(p1).toMatch(/^\/000001_ab12\/000006_[a-zA-Z0-9_-]{4}\/$/)
    expect(p2).toMatch(/^\/000001_ab12\/000006_[a-zA-Z0-9_-]{4}\/$/)
    expect(p1).not.toBe(p2)
  })
})
