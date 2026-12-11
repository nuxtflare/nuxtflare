import { describe, it, expect, vi, beforeEach } from "vite-plus/test"

// Mock virtual modules before any server imports
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { useVectorSearch, useEmbeddings } from "../src/runtime/app/composables/ai"
import { createMockVectorizeIndex, createEdgeTestContext } from "../src/runtime/test-utils"

describe("Cloudflare Vectorize Mock & Edge Test Context", () => {
  it("initializes an in-memory mock Vectorize index", async () => {
    const idx = createMockVectorizeIndex({ dimensions: 4 })
    const details = await idx.describe()
    expect(details.dimensions).toBe(4)
    expect(details.metric).toBe("cosine")
    expect(details.vectorCount).toBe(0)
  })

  it("upserts and queries vectors using cosine similarity", async () => {
    const idx = createMockVectorizeIndex()

    await idx.upsert([
      {
        id: "vec-1",
        values: [1, 0, 0, 0],
        metadata: { title: "First vector" },
      },
      {
        id: "vec-2",
        values: [0, 1, 0, 0],
        metadata: { title: "Second vector" },
      },
      {
        id: "vec-3",
        values: [0.9, 0.1, 0, 0],
        metadata: { title: "Third vector (close to first)" },
      },
    ])

    const res = await idx.query([1, 0, 0, 0], { topK: 2, returnMetadata: true })
    expect(res.count).toBe(2)
    expect(res.matches[0].id).toBe("vec-1")
    expect(res.matches[0].score).toBeCloseTo(1.0, 4)
    expect(res.matches[0].metadata?.title).toBe("First vector")
    expect(res.matches[1].id).toBe("vec-3")
  })

  it("supports namespace and metadata filtering", async () => {
    const idx = createMockVectorizeIndex()

    await idx.upsert([
      {
        id: "a1",
        values: [1, 1],
        namespace: "docs",
        metadata: { category: "guide" },
      },
      {
        id: "a2",
        values: [1, 1],
        namespace: "blog",
        metadata: { category: "news" },
      },
    ])

    const docsRes = await idx.query([1, 1], { namespace: "docs" })
    expect(docsRes.matches.length).toBe(1)
    expect(docsRes.matches[0].id).toBe("a1")

    const filterRes = await idx.query([1, 1], { filter: { category: "news" } })
    expect(filterRes.matches.length).toBe(1)
    expect(filterRes.matches[0].id).toBe("a2")
  })

  it("deletes vectors by ID", async () => {
    const idx = createMockVectorizeIndex()
    await idx.upsert([
      { id: "del-1", values: [1, 0] },
      { id: "keep-1", values: [0, 1] },
    ])

    await idx.deleteByIds(["del-1"])
    const remaining = await idx.getByIds(["del-1", "keep-1"])
    expect(remaining.length).toBe(1)
    expect(remaining[0].id).toBe("keep-1")
  })

  it("createEdgeTestContext integrates mock Vectorize binding", async () => {
    const edge = createEdgeTestContext()
    expect(edge.vectorize).toBeDefined()
    expect(typeof edge.vectorize.query).toBe("function")

    await edge.vectorize.upsert([{ id: "ctx-1", values: [1, 2, 3] }])
    const desc = await edge.vectorize.describe()
    expect(desc.vectorCount).toBe(1)
    edge.cleanup()
  })
})

describe("Client Composables (useVectorSearch & useEmbeddings)", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  describe("useVectorSearch", () => {
    it("initializes with reactive query, empty results, and idle status", () => {
      const { searchQuery, results, status, count, error } = useVectorSearch({
        initialQuery: "initial search",
      })

      expect(searchQuery.value).toBe("initial search")
      expect(results.value).toEqual([])
      expect(status.value).toBe("idle")
      expect(count.value).toBe(0)
      expect(error.value).toBeNull()
    })

    it("executes search and updates results, count, and status", async () => {
      const mockMatches = [
        { id: "1", score: 0.95, metadata: { title: "Documentation" } },
        { id: "2", score: 0.88, metadata: { title: "Guides" } },
      ]

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ matches: mockMatches, count: 2 }),
      }) as any

      const onSuccess = vi.fn()
      const { searchQuery, results, status, count, search } = useVectorSearch({
        index: "docs",
        topK: 2,
        onSuccess,
      })

      const searchPromise = search("cloudflare vectorize")
      expect(status.value).toBe("searching")

      const res = await searchPromise
      expect(res).toEqual(mockMatches)
      expect(results.value).toEqual(mockMatches)
      expect(count.value).toBe(2)
      expect(status.value).toBe("success")
      expect(searchQuery.value).toBe("cloudflare vectorize")
      expect(onSuccess).toHaveBeenCalledWith(mockMatches)

      expect(global.fetch).toHaveBeenCalledWith(
        "/api/ai/search",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            query: "cloudflare vectorize",
            index: "docs",
            topK: 2,
          }),
        }),
      )
    })

    it("handles search error gracefully and triggers onError callback", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
      }) as any

      const onError = vi.fn()
      const { results, status, error, search } = useVectorSearch({ onError })

      const res = await search("broken query")
      expect(res).toEqual([])
      expect(results.value).toEqual([])
      expect(status.value).toBe("error")
      expect(error.value).toBeDefined()
      expect(onError).toHaveBeenCalled()
    })

    it("clears query, results, and resets status on clear()", async () => {
      const mockMatches = [{ id: "m1", score: 0.9 }]
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ matches: mockMatches }),
      }) as any

      const { searchQuery, results, status, search, clear } = useVectorSearch()
      await search("search term")
      expect(results.value.length).toBe(1)

      clear()
      expect(searchQuery.value).toBe("")
      expect(results.value).toEqual([])
      expect(status.value).toBe("idle")
    })

    it("aborts active in-flight request when abort() is called", () => {
      global.fetch = vi.fn().mockReturnValue(new Promise(() => {})) as any // never resolves

      const { status, search, abort } = useVectorSearch()
      void search("long search")
      expect(status.value).toBe("searching")

      abort()
      expect(status.value).toBe("idle")
    })
  })

  describe("useEmbeddings", () => {
    it("generates embeddings and updates reactive state", async () => {
      const mockEmbeddings = [[0.1, 0.2, 0.3]]
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: mockEmbeddings }),
      }) as any

      const onSuccess = vi.fn()
      const { embeddings, isEmbedding, status, embed } = useEmbeddings({ onSuccess })

      expect(status.value).toBe("idle")
      const promise = embed("Generate vectors")
      expect(isEmbedding.value).toBe(true)
      expect(status.value).toBe("loading")

      const res = await promise
      expect(res).toEqual(mockEmbeddings)
      expect(embeddings.value).toEqual(mockEmbeddings)
      expect(status.value).toBe("success")
      expect(isEmbedding.value).toBe(false)
      expect(onSuccess).toHaveBeenCalledWith(mockEmbeddings)
    })

    it("handles embedding error gracefully", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: "Bad Request",
      }) as any

      const onError = vi.fn()
      const { embeddings, status, error, embed } = useEmbeddings({ onError })

      const res = await embed("")
      expect(res).toEqual([])
      expect(embeddings.value).toEqual([])
      expect(status.value).toBe("error")
      expect(error.value).toBeDefined()
      expect(onError).toHaveBeenCalled()
    })
  })
})
