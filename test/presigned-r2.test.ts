import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { setCloudflareEnv } from "../src/runtime/bindings"
import { createBlob, blob, storage } from "../src/runtime/blob"
import { createPresignedUploadUrl } from "../src/runtime/server/utils/storage"
import { createMockR2Bucket } from "../src/runtime/test-utils"

describe("Direct Client-to-R2 Presigned Uploads (storage.createUploadUrl)", () => {
  let mockBucket: ReturnType<typeof createMockR2Bucket>
  let customBucket: ReturnType<typeof createMockR2Bucket>

  beforeEach(() => {
    mockBucket = createMockR2Bucket()
    customBucket = createMockR2Bucket()

    setCloudflareEnv({
      BLOB: mockBucket,
      CUSTOM_STORAGE: customBucket,
    })
  })

  afterEach(() => {
    setCloudflareEnv({})
  })

  describe("blob.createUploadUrl / storage.createUploadUrl", () => {
    it("generates a direct R2 presigned upload URL with defaults", async () => {
      const result = await storage.createUploadUrl("uploads/document.pdf")

      expect(result).toBeDefined()
      expect(result.key).toBe("uploads/document.pdf")
      expect(result.url).toContain("mock-r2.cloudflarestorage.com")
      expect(result.url).toContain("uploads%2Fdocument.pdf")
      expect(result.expiresAt).toBeGreaterThan(Date.now())
      // Default expiry is 15 minutes (900 seconds)
      expect(result.expiresAt).toBeLessThanOrEqual(Date.now() + 900 * 1000 + 1000)
    })

    it("accepts numeric expiresIn in seconds", async () => {
      const before = Date.now()
      const result = await blob.createUploadUrl("photos/avatar.png", {
        expiresIn: 3600, // 1 hour
      })

      expect(result.key).toBe("photos/avatar.png")
      expect(result.expiresAt).toBeGreaterThanOrEqual(before + 3600 * 1000)
      expect(result.expiresAt).toBeLessThanOrEqual(Date.now() + 3600 * 1000 + 1000)
    })

    it("accepts human duration strings for expiresIn", async () => {
      const before = Date.now()
      const result = await storage.createUploadUrl("videos/clip.mp4", {
        expiresIn: "30 minutes",
      })

      expect(result.expiresAt).toBeGreaterThanOrEqual(before + 1800 * 1000)
      expect(result.expiresAt).toBeLessThanOrEqual(Date.now() + 1800 * 1000 + 1000)
    })

    it("accepts hours and days duration strings", async () => {
      const before = Date.now()
      const resultHours = await blob.createUploadUrl("files/archive.zip", {
        expiresIn: "2h",
      })
      expect(resultHours.expiresAt).toBeGreaterThanOrEqual(before + 7200 * 1000)

      const resultDays = await blob.createUploadUrl("backups/dump.tar", {
        expiresIn: "1 day",
      })
      expect(resultDays.expiresAt).toBeGreaterThanOrEqual(before + 86400 * 1000)
    })

    it("passes contentType to the R2 bucket createPresignedUrl method", async () => {
      const spy = vi.spyOn(mockBucket, "createPresignedUrl")

      await storage.createUploadUrl("images/logo.svg", {
        contentType: "image/svg+xml",
        expiresIn: 600,
      })

      expect(spy).toHaveBeenCalledWith("images/logo.svg", {
        expiresIn: 600,
        method: "PUT",
        httpHeaders: { "Content-Type": "image/svg+xml" },
      })
    })

    it("works with bucket-scoped instances", async () => {
      const customStorage = storage.bucket("CUSTOM_STORAGE")
      const result = await customStorage.createUploadUrl("tenant/data.csv")

      expect(result.key).toBe("tenant/data.csv")
      expect(result.url).toBeDefined()
    })

    it("rejects invalid pathnames with directory traversal", async () => {
      await expect(storage.createUploadUrl("../etc/passwd")).rejects.toThrow(
        /invalid path segment/i,
      )
      await expect(storage.createUploadUrl("folder/../file.txt")).rejects.toThrow(
        /invalid path segment/i,
      )
    })

    it("rejects pathnames with leading or trailing slash", async () => {
      await expect(storage.createUploadUrl("/root/file.txt")).rejects.toThrow(
        /must not start or end with "\/"/i,
      )
      await expect(storage.createUploadUrl("folder/sub/")).rejects.toThrow(
        /must not start or end with "\/"/i,
      )
    })

    it("rejects empty or non-string pathnames", async () => {
      await expect(storage.createUploadUrl("")).rejects.toThrow(/non-empty string/i)
      await expect(storage.createUploadUrl(null as any)).rejects.toThrow(/non-empty string/i)
    })

    it("falls back gracefully when createPresignedUrl is not natively supported", async () => {
      // Mock bucket without createPresignedUrl method
      const plainBucket = {
        ...createMockR2Bucket(),
        createPresignedUrl: undefined,
      }
      setCloudflareEnv({ BLOB: plainBucket })

      const result = await storage.createUploadUrl("fallback/test.txt")
      expect(result.key).toBe("fallback/test.txt")
      expect(result.url).toContain("mock-r2.cloudflarestorage.com")
      expect(result.expiresAt).toBeGreaterThan(Date.now())
    })
  })

  describe("createPresignedUploadUrl server utility", () => {
    it("generates presigned upload URL via server helper", async () => {
      const mockEvent: any = {
        context: {
          cloudflare: {
            env: {
              BLOB: mockBucket,
            },
          },
        },
      }

      const result = await createPresignedUploadUrl(mockEvent, {
        pathname: "reports/q3.xlsx",
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        expiresIn: "45m",
      })

      expect(result.key).toBe("reports/q3.xlsx")
      expect(result.url).toBeDefined()
      expect(result.expiresAt).toBeGreaterThan(Date.now() + 2600 * 1000)
    })
  })
})
