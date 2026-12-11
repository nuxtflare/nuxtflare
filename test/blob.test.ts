import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

vi.mock("#flare/auth/schema", () => ({}))
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import { setCloudflareEnv } from "../src/runtime/bindings"
import { createBlob, blob, storage, createStorage } from "../src/runtime/blob"
import { sanitizeFilename } from "../src/runtime/server/utils/storage"
import { createMockR2Bucket } from "../src/runtime/test-utils"

describe("Blob & Storage Primitive (Void Cloud Parity)", () => {
  let mockBucket: ReturnType<typeof createMockR2Bucket>
  let secondaryBucket: ReturnType<typeof createMockR2Bucket>

  beforeEach(() => {
    mockBucket = createMockR2Bucket()
    secondaryBucket = createMockR2Bucket()

    setCloudflareEnv({
      BLOB: mockBucket,
      SECONDARY_BUCKET: secondaryBucket,
    })
  })

  afterEach(() => {
    setCloudflareEnv({})
    delete process.env.NUXT_PUBLIC_FLARE_BLOB_CDN_URL
    delete process.env.FLARE_BLOB_CDN_URL
    delete process.env.FLARE_STORAGE_PREFIX
  })

  describe("storage alias parity with blob", () => {
    it("exports storage as an exact reference to blob", () => {
      expect(storage).toBe(blob)
      expect(createStorage).toBe(createBlob)
    })
  })

  describe("Core CRUD operations", () => {
    it("puts and gets string content", async () => {
      const res = await blob.put("hello.txt", "Hello World", {
        contentType: "text/plain",
      })
      expect(res.pathname).toBe("hello.txt")
      expect(res.size).toBe(11)

      const text = await blob.text("hello.txt")
      expect(text).toBe("Hello World")
    })

    it("puts and gets JSON content", async () => {
      const payload = { id: 123, status: "active" }
      await blob.put("data.json", JSON.stringify(payload), {
        contentType: "application/json",
      })

      const retrieved = await blob.json<typeof payload>("data.json")
      expect(retrieved).toEqual(payload)
    })

    it("has() and head() return existence and metadata", async () => {
      expect(await blob.has("missing.txt")).toBe(false)
      expect(await blob.head("missing.txt")).toBeNull()

      await blob.put("exists.txt", "yes")

      expect(await blob.has("exists.txt")).toBe(true)
      const head = await blob.head("exists.txt")
      expect(head).toBeDefined()
      expect(head?.key).toBe("exists.txt")
    })

    it("deletes single and multiple keys", async () => {
      await blob.put("a.txt", "1")
      await blob.put("b.txt", "2")
      await blob.put("c.txt", "3")

      await blob.delete("a.txt")
      expect(await blob.has("a.txt")).toBe(false)

      await blob.delete(["b.txt", "c.txt"])
      expect(await blob.has("b.txt")).toBe(false)
      expect(await blob.has("c.txt")).toBe(false)
    })

    it("lists objects with prefix filtering", async () => {
      await blob.put("avatars/u1.png", "img1")
      await blob.put("avatars/u2.png", "img2")
      await blob.put("docs/readme.md", "doc")

      const avatars = await blob.list({ prefix: "avatars/" })
      expect(avatars.objects.length).toBe(2)
      expect(avatars.blobs.length).toBe(2)
      expect(avatars.blobs.map((b) => b.pathname)).toContain("avatars/u1.png")
      expect(avatars.blobs.map((b) => b.pathname)).toContain("avatars/u2.png")
    })
  })

  describe("blob.copy() (Void Storage parity)", () => {
    it("duplicates an object and preserves metadata", async () => {
      await blob.put("original.jpg", "image-bytes", {
        contentType: "image/jpeg",
        customMetadata: { author: "Alice" },
      })

      const copied = await blob.copy("original.jpg", "backup.jpg")
      expect(copied.pathname).toBe("backup.jpg")
      expect(copied.contentType).toBe("image/jpeg")

      const content = await blob.text("backup.jpg")
      expect(content).toBe("image-bytes")

      const head = await blob.head("backup.jpg")
      expect(head?.customMetadata?.author).toBe("Alice")
    })

    it("allows overriding metadata during copy", async () => {
      await blob.put("source.png", "source-data", {
        contentType: "image/png",
        customMetadata: { v: "1" },
      })

      await blob.copy("source.png", "target.png", {
        contentType: "image/webp",
        customMetadata: { v: "2", status: "converted" },
      })

      const head = await blob.head("target.png")
      expect(head?.httpMetadata?.contentType).toBe("image/webp")
      expect(head?.customMetadata?.v).toBe("2")
      expect(head?.customMetadata?.status).toBe("converted")
    })

    it("throws 404 when copying a non-existent source", async () => {
      await expect(blob.copy("non-existent.txt", "dest.txt")).rejects.toThrow(
        'Source blob not found: "non-existent.txt"',
      )
    })
  })

  describe("blob.url() helper", () => {
    it("returns default API storage route", () => {
      expect(blob.url("photos/cover.jpg")).toBe("/api/storage/file/photos/cover.jpg")
      expect(blob.url("/photos/cover.jpg")).toBe("/api/storage/file/photos/cover.jpg")
    })

    it("returns configured CDN URL when env var is set", () => {
      process.env.NUXT_PUBLIC_FLARE_BLOB_CDN_URL = "https://cdn.example.com"
      expect(blob.url("assets/logo.svg")).toBe("https://cdn.example.com/assets/logo.svg")
    })
  })

  describe("blob.bucket() bucket-switching (Void parity)", () => {
    it("switches to a secondary bucket binding seamlessly", async () => {
      const sec = blob.bucket("SECONDARY_BUCKET")
      await sec.put("invoices/inv-001.pdf", "PDF DATA")

      expect(await sec.has("invoices/inv-001.pdf")).toBe(true)
      // Primary bucket should not have it
      expect(await blob.has("invoices/inv-001.pdf")).toBe(false)
    })
  })

  describe("blob.serve() security hardening", () => {
    it("adds X-Content-Type-Options: nosniff on all responses", async () => {
      await blob.put("test.txt", "text", { contentType: "text/plain" })

      const event = { req: new Request("https://example.com/test.txt") }
      const res = await blob.serve(event as any, "test.txt")

      expect(res.headers.get("x-content-type-options")).toBe("nosniff")
      expect(res.headers.get("accept-ranges")).toBe("bytes")
    })

    it("forces attachment Content-Disposition for HTML/SVG to prevent Stored XSS", async () => {
      await blob.put("malicious.svg", "<svg><script>alert(1)</script></svg>", {
        contentType: "image/svg+xml",
      })
      await blob.put("page.html", "<h1>Hello</h1>", {
        contentType: "text/html",
      })

      const event = { req: new Request("https://example.com/file") }
      const resSvg = await blob.serve(event as any, "malicious.svg")
      const resHtml = await blob.serve(event as any, "page.html")

      expect(resSvg.headers.get("content-disposition")).toBe("attachment")
      expect(resSvg.headers.get("x-content-type-options")).toBe("nosniff")
      expect(resHtml.headers.get("content-disposition")).toBe("attachment")
      expect(resHtml.headers.get("x-content-type-options")).toBe("nosniff")
    })

    it("returns 304 Not Modified when matching If-None-Match header is sent", async () => {
      const putRes = await blob.put("cached.txt", "cache-content")
      const etag = putRes.etag

      const event = {
        req: new Request("https://example.com/cached.txt", {
          headers: { "if-none-match": `"${etag}"` },
        }),
      }
      const res = await blob.serve(event as any, "cached.txt")
      expect(res.status).toBe(304)
    })
  })

  describe("sanitizeFilename safety & path traversal resistance", () => {
    it("safely normalizes standard file names", () => {
      expect(sanitizeFilename("My Photo 2026.PNG")).toBe("my-photo-2026.png")
      expect(sanitizeFilename("hello---world.pdf")).toBe("hello-world.pdf")
    })

    it("prevents directory traversal segments from producing dangerous keys", () => {
      expect(sanitizeFilename("..")).toBe("unnamed-file")
      expect(sanitizeFilename(".")).toBe("unnamed-file")
      expect(sanitizeFilename("...")).toBe("unnamed-file")
      expect(sanitizeFilename("---")).toBe("unnamed-file")
      expect(sanitizeFilename("")).toBe("unnamed-file")
    })
  })
})
