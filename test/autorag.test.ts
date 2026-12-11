import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test"

// Mock virtual modules before any server imports
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { setCloudflareEnv } from "../src/runtime/bindings"
import {
  autorag,
  createAutoRag,
  useAutoRag,
  splitTextIntoChunks,
} from "../src/runtime/server/utils/rag"
import { createMockVectorizeIndex } from "../src/runtime/test-utils"

describe("AutoRAG: Cloudflare Managed Edge RAG Facade", () => {
  beforeEach(() => {
    setCloudflareEnv({})
  })

  // ── 1. Indexing raw text ───────────────────────────────────────────────────

  describe("autorag.index", () => {
    it("indexes raw string text and auto-generates documentId", async () => {
      const result = await autorag.index(
        "Cloudflare Workers AI enables running serverless GPU inference globally.",
      )
      expect(result.documentId).toBeDefined()
      expect(result.documentId.length).toBeGreaterThan(0)
      expect(result.chunksIndexed).toBeGreaterThanOrEqual(1)
    })

    it("indexes raw text with explicit document ID and metadata", async () => {
      const result = await autorag.index(
        "NuxtFlare is an enterprise Cloudflare edge platform for Nuxt.",
        {
          id: "intro-doc",
          metadata: { category: "platform", version: "2.0" },
          namespace: "test-ns",
        },
      )
      expect(result.documentId).toBe("intro-doc")
      expect(result.chunksIndexed).toBe(1)
    })

    it("indexes object input with title and metadata", async () => {
      const result = await autorag.index({
        id: "auth-doc",
        title: "Authentication Guide",
        text: "NuxtFlare Auth brings enterprise-ready edge auth directly to Cloudflare D1.",
        metadata: { tag: "security" },
      })
      expect(result.documentId).toBe("auth-doc")
      expect(result.chunksIndexed).toBe(1)
    })

    it("handles empty text gracefully", async () => {
      const result = await autorag.index("")
      expect(result.chunksIndexed).toBe(0)
    })

    it("chunks large text into multiple vector items", async () => {
      const longText = Array.from(
        { length: 50 },
        (_, i) => `Paragraph ${i}: Detailed context about system component #${i}.`,
      ).join("\n\n")
      const result = await autorag.index(longText, {
        id: "large-doc",
        chunking: { chunkSize: 200, chunkOverlap: 20 },
      })
      expect(result.chunksIndexed).toBeGreaterThan(1)
    })
  })

  // ── 2. Searching & semantic retrieval ──────────────────────────────────────

  describe("autorag.search", () => {
    beforeEach(async () => {
      await autorag.index(
        "Cloudflare Workflows is a built-in durable execution engine that persists state across steps.",
        { id: "cf-workflows", metadata: { topic: "workflows" } },
      )
      await autorag.index(
        "Durable Objects with embedded SQLite provide zero-latency ACID storage inside each edge actor isolate.",
        { id: "cf-do-sqlite", metadata: { topic: "storage" } },
      )
    })

    it("searches and returns matching chunks and formatted context", async () => {
      const searchResult = await autorag.search("workflows durable execution")
      expect(searchResult.totalCount).toBeGreaterThanOrEqual(1)
      expect(searchResult.matches.length).toBeGreaterThanOrEqual(1)
      expect(searchResult.contextText).toBeDefined()
      expect(typeof searchResult.contextText).toBe("string")
    })

    it("supports topK limit in search", async () => {
      const searchResult = await autorag.search("Cloudflare", { topK: 1 })
      expect(searchResult.matches.length).toBeLessThanOrEqual(1)
    })

    it("supports namespace filtering in search", async () => {
      await autorag.index("Isolated knowledge in private namespace", {
        id: "private-doc",
        namespace: "secret-ns",
      })

      const searchInNs = await autorag.search("Isolated knowledge", { namespace: "secret-ns" })
      expect(searchInNs.matches.some((m) => m.documentId === "private-doc")).toBe(true)

      const searchOtherNs = await autorag.search("Isolated knowledge", { namespace: "other-ns" })
      expect(searchOtherNs.matches.some((m) => m.documentId === "private-doc")).toBe(false)
    })
  })

  // ── 3. Grounded Q&A (autorag.answer) ───────────────────────────────────────

  describe("autorag.answer", () => {
    it("answers queries with grounded context sources", async () => {
      await autorag.index("The secret server port is 9988.", { id: "port-doc" })

      const res = await autorag.answer("What is the secret server port?")
      expect(res.answer).toBeDefined()
      expect(typeof res.answer).toBe("string")
      expect(res.sources).toBeDefined()
      expect(res.sources.length).toBeGreaterThanOrEqual(1)
      expect(res.query).toBe("What is the secret server port?")
    })
  })

  // ── 4. Document deletion ───────────────────────────────────────────────────

  describe("autorag.delete", () => {
    it("deletes a document and its chunks from the index", async () => {
      await autorag.index("Temporary ephemeral text to be deleted immediately.", {
        id: "to-delete-doc",
      })

      // Verify it exists in search
      const before = await autorag.search("Temporary ephemeral text")
      expect(before.matches.some((m) => m.documentId === "to-delete-doc")).toBe(true)

      // Delete document
      await autorag.delete("to-delete-doc")

      // Verify it is removed
      const after = await autorag.search("Temporary ephemeral text")
      expect(after.matches.some((m) => m.documentId === "to-delete-doc")).toBe(false)
    })
  })

  // ── 5. R2 Storage Ingestion (autorag.syncR2 & r2://) ────────────────────────

  describe("R2 Storage Ingestion", () => {
    let mockBucket: any

    beforeEach(() => {
      const files = new Map<string, string>([
        ["docs/guide.md", "# Guide\nHow to configure Cloudflare R2 presigned uploads."],
        ["docs/api.txt", "API Reference: endpoints and parameters."],
        ["docs/image.png", "binary data"],
      ])

      mockBucket = {
        async get(key: string) {
          if (!files.has(key)) return null
          const content = files.get(key)!
          return {
            text: async () => content,
            size: content.length,
          }
        },
        async list({ prefix }: { prefix?: string }) {
          const matchingKeys = Array.from(files.keys()).filter((k) =>
            prefix ? k.startsWith(prefix) : true,
          )
          return {
            objects: matchingKeys.map((key) => ({
              key,
              size: files.get(key)!.length,
            })),
          }
        },
      }

      setCloudflareEnv({ BUCKET: mockBucket })
    })

    it("syncR2() scans R2 bucket, indexes text files, and skips binary files", async () => {
      const result = await autorag.syncR2({ prefix: "docs/" })
      expect(result.indexedCount).toBe(2) // guide.md and api.txt
      expect(result.skippedCount).toBe(1) // image.png

      const search = await autorag.search("presigned uploads")
      expect(search.matches.some((m) => m.documentId === "docs/guide.md")).toBe(true)
    })

    it("indexes file directly from R2 URI string (r2://docs/api.txt)", async () => {
      const result = await autorag.index("r2://docs/api.txt")
      expect(result.documentId).toBe("docs/api.txt")
      expect(result.chunksIndexed).toBe(1)

      const search = await autorag.search("API Reference")
      expect(search.matches.some((m) => m.documentId === "docs/api.txt")).toBe(true)
    })

    it("indexes file from object with key property ({ key: 'docs/guide.md' })", async () => {
      const result = await autorag.index({ key: "docs/guide.md" })
      expect(result.documentId).toBe("docs/guide.md")
      expect(result.chunksIndexed).toBe(1)
    })

    it("throws clear error when R2 file is not found", async () => {
      await expect(autorag.index("r2://nonexistent.md")).rejects.toThrow(/R2 object not found/)
    })
  })

  // ── 6. Agent Tool integration (autorag.asTool) ─────────────────────────────

  describe("autorag.asTool", () => {
    it("generates an AgentTool for autonomous edge agents", async () => {
      const tool = autorag.asTool({
        name: "searchKnowledge",
        description: "Search internal knowledge base",
      })

      expect(tool.name).toBe("searchKnowledge")
      expect(tool.description).toBe("Search internal knowledge base")
      expect(tool.parameters).toBeDefined()
      expect(typeof tool.execute).toBe("function")

      const res = await tool.execute({ query: "Cloudflare" })
      expect(res).toHaveProperty("resultsCount")
      expect(res).toHaveProperty("context")
    })
  })

  // ── 7. Custom AutoRAG instance (createAutoRag) ──────────────────────────────

  describe("createAutoRag", () => {
    it("creates an isolated AutoRAG instance with custom namespace", async () => {
      const customAutoRag = createAutoRag({
        namespace: "tenant-123",
        embeddingModel: "@cf/baai/bge-base-en-v1.5",
      })

      const res = await customAutoRag.index("Tenant specific document", { id: "doc-t1" })
      expect(res.chunksIndexed).toBe(1)

      const found = await customAutoRag.search("Tenant specific document")
      expect(found.matches.some((m) => m.documentId === "doc-t1")).toBe(true)
    })
  })

  // ── 8. Text chunker robustness & boundary constraints ───────────────────────

  describe("splitTextIntoChunks text splitter robustness", () => {
    it("never hangs when chunkOverlap >= chunkSize (infinite loop protection)", () => {
      const longText = "a".repeat(500)
      const chunks = splitTextIntoChunks(longText, { chunkSize: 100, chunkOverlap: 100 })
      expect(chunks.length).toBeGreaterThan(1)
      expect(chunks.every((c) => c.length <= 100)).toBe(true)
    })

    it("clamps chunkOverlap when negative or oversized", () => {
      const text = "Word ".repeat(100)
      const chunks = splitTextIntoChunks(text, { chunkSize: 150, chunkOverlap: 300 })
      expect(chunks.length).toBeGreaterThan(1)
      expect(chunks.every((c) => c.length <= 150)).toBe(true)
    })

    it("splits oversized segment recursively even when preceded by short intro", () => {
      const input = "Short intro.\n\n" + "Detailed content with many sentences. ".repeat(40)
      const chunks = splitTextIntoChunks(input, { chunkSize: 200, chunkOverlap: 20 })
      expect(chunks.length).toBeGreaterThan(1)
      // Every chunk must respect chunkSize limit
      for (const c of chunks) {
        expect(c.length).toBeLessThanOrEqual(200)
      }
    })

    it("handles non-string and empty inputs gracefully", () => {
      expect(splitTextIntoChunks("")).toEqual([])
      expect(splitTextIntoChunks(null as any)).toEqual([])
      expect(splitTextIntoChunks(undefined as any)).toEqual([])
    })
  })
})
