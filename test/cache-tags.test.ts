import { describe, it, expect, vi, beforeEach } from "vite-plus/test"

import { setCacheTags, tagCache, revalidateTag } from "../src/runtime/cache"

describe("Edge Cache Tag Purging & Cache-Tag Headers", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    delete process.env.CLOUDFLARE_ZONE_ID
    delete process.env.CLOUDFLARE_API_TOKEN
  })

  describe("setCacheTags / tagCache", () => {
    it("sets Cache-Tag header on event with node.res.setHeader", () => {
      const headersMap: Record<string, string> = {}
      const mockEvent = {
        node: {
          res: {
            setHeader: (name: string, value: string) => {
              headersMap[name.toLowerCase()] = value
            },
          },
        },
      }

      setCacheTags(mockEvent, ["posts", "author:123"])
      expect(headersMap["cache-tag"]).toBe("posts,author:123")
    })

    it("sets Cache-Tag header on Headers object", () => {
      const headers = new Headers()
      const mockEvent = { headers }

      tagCache(mockEvent, "single-tag")
      expect(headers.get("Cache-Tag")).toBe("single-tag")
    })

    it("sets Cache-Tag header directly on standard Response object", () => {
      const response = new Response("ok", { headers: new Headers() })

      setCacheTags(response, ["articles", "comments", "user:5"])
      expect(response.headers.get("Cache-Tag")).toBe("articles,comments,user:5")
    })

    it("trims whitespace and ignores empty tag values", () => {
      const headers = new Headers()
      const mockEvent = { headers }

      setCacheTags(mockEvent, ["  valid-tag  ", "", "  ", "another-tag"])
      expect(headers.get("Cache-Tag")).toBe("valid-tag,another-tag")
    })
  })

  describe("revalidateTag", () => {
    it("returns empty result when no tags provided", async () => {
      const res = await revalidateTag([])
      expect(res).toEqual({ success: true, tags: [], purged: false })
    })

    it("returns purged: false gracefully in dev/test environment without Cloudflare credentials", async () => {
      const res = await revalidateTag(["products", "product-99"], { purgeStorage: false })
      expect(res).toEqual({
        success: true,
        tags: ["products", "product-99"],
        purged: false,
      })
    })

    it("calls Cloudflare purge cache API when zoneId and apiToken are present", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, result: { id: "purge-1" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )

      const res = await revalidateTag(["blog", "featured"], {
        zoneId: "test-zone-id",
        apiToken: "test-api-token",
        purgeStorage: false,
      })

      expect(res).toEqual({
        success: true,
        tags: ["blog", "featured"],
        purged: true,
      })

      expect(fetchSpy).toHaveBeenCalledWith(
        "https://api.cloudflare.com/client/v4/zones/test-zone-id/purge_cache",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            Authorization: "Bearer test-api-token",
            "Content-Type": "application/json",
          }),
          body: JSON.stringify({ tags: ["blog", "featured"] }),
        }),
      )
    })

    it("handles Cloudflare API error response properly", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            errors: [{ code: 1000, message: "Invalid tag specification" }],
          }),
          {
            status: 400,
            headers: { "Content-Type": "application/json" },
          },
        ),
      )

      const res = await revalidateTag("invalid-tag", {
        zoneId: "test-zone-id",
        apiToken: "test-api-token",
        purgeStorage: false,
      })

      expect(res.success).toBe(false)
      expect(res.purged).toBe(false)
      expect(res.error).toBe("Invalid tag specification")
    })
  })
})
