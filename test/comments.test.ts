import { describe, it, expect, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { batchModerateComments } from "../src/runtime/server/utils/comments"
import { assertValidTargetUrn, isValidTargetUrn } from "../src/runtime/server/utils/urn"

describe("targetUrn validation", () => {
  it("accepts valid structured targetUrn strings", () => {
    expect(() => assertValidTargetUrn("urn:blog:abc-123")).not.toThrow()
    expect(() => assertValidTargetUrn("urn:product:item_456.v2")).not.toThrow()
    expect(() => assertValidTargetUrn("article-123")).not.toThrow()
    expect(() => assertValidTargetUrn("comment_target:section.sub-item_99")).not.toThrow()
    expect(isValidTargetUrn("urn:blog:abc-123")).toBe(true)
  })

  it("rejects malicious or invalid targetUrn inputs", () => {
    expect(() => assertValidTargetUrn("")).toThrow("Invalid targetUrn")
    expect(() => assertValidTargetUrn("javascript:alert(1)")).toThrow("Invalid targetUrn")
    expect(() => assertValidTargetUrn("../admin/users")).toThrow("Invalid targetUrn")
    expect(() => assertValidTargetUrn("urn:post with spaces")).toThrow("Invalid targetUrn")
    expect(() => assertValidTargetUrn("<script>bad</script>")).toThrow("Invalid targetUrn")
    expect(() => assertValidTargetUrn("a".repeat(513))).toThrow("Invalid targetUrn")
    expect(isValidTargetUrn("javascript:alert(1)")).toBe(false)
  })
})

describe("batchModerateComments", () => {
  it("returns success: true and count: 0 for empty ids list", async () => {
    const result = await batchModerateComments({ ids: [], action: "approve" })
    expect(result).toEqual({ success: true, count: 0 })
  })

  it("filters out empty or falsy strings from ids list", async () => {
    const result = await batchModerateComments({ ids: ["", "  "] as any, action: "spam" })
    expect(result).toEqual({ success: true, count: 0 })
  })
})
