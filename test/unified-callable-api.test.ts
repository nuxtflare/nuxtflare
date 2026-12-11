import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

const mockEnv: Record<string, any> = {}

vi.mock("../src/runtime/bindings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/runtime/bindings")>()
  return {
    ...actual,
    getCloudflareEnv: () => mockEnv,
  }
})

import { blob } from "../src/runtime/blob"
import { kv } from "../src/runtime/kv"
import { queue } from "../src/runtime/queue"
import { vectorize } from "../src/runtime/vectorize"

describe("Unified Callable Primitive API (x / x('name'))", () => {
  const g = globalThis as any

  beforeEach(() => {
    g.__flare_default_bindings__ = {
      kv: "KV",
      blob: "BLOB",
      queue: "QUEUE",
      vectorize: "VECTORIZE",
    }
    Object.assign(mockEnv, {
      KV: {
        get: vi.fn(async (k: string) => `primary:${k}`),
        put: vi.fn(async () => {}),
        delete: vi.fn(async () => {}),
        list: vi.fn(async () => ({ keys: [], list_complete: true, cacheStatus: null })),
        getWithMetadata: vi.fn(async () => ({ value: null, metadata: null })),
      },
      SESSIONS_KV: {
        get: vi.fn(async (k: string) => `sessions:${k}`),
        put: vi.fn(async () => {}),
        delete: vi.fn(async () => {}),
        list: vi.fn(async () => ({ keys: [], list_complete: true, cacheStatus: null })),
        getWithMetadata: vi.fn(async () => ({ value: null, metadata: null })),
      },
      BLOB: {
        get: vi.fn(async (k: string) => ({ key: `primary:${k}` })),
      },
      MEDIA_BLOB: {
        get: vi.fn(async (k: string) => ({ key: `media:${k}` })),
      },
      QUEUE: {
        send: vi.fn(async () => {}),
        sendBatch: vi.fn(async () => {}),
      },
      EMAILS_QUEUE: {
        send: vi.fn(async () => {}),
        sendBatch: vi.fn(async () => {}),
      },
      VECTORIZE: {
        query: vi.fn(async () => ({ matches: [{ id: "primary", score: 1 }], count: 1 })),
      },
      PRODUCTS_VECTORIZE: {
        query: vi.fn(async () => ({ matches: [{ id: "products", score: 1 }], count: 1 })),
      },
    })
  })

  afterEach(() => {
    for (const k of Object.keys(mockEnv)) delete mockEnv[k]
    delete g.__flare_default_bindings__
    delete g.__flare_kv_clients__
    delete g.__flare_blob_clients__
    delete g.__flare_queue_clients__
    delete g.__flare_vectorize_clients__
  })

  it("kv works as primary and callable secondary kv('sessions')", async () => {
    expect(await kv.get("foo")).toBe("primary:foo")
    expect(await kv("sessions").get("foo")).toBe("sessions:foo")
  })

  it("blob works as primary and callable secondary blob('media')", async () => {
    expect(blob.raw().get).toBeDefined()
    expect((await blob("media").raw().get("logo.png")) as any).toEqual({ key: "media:logo.png" })
  })

  it("queue works as primary and callable secondary queue('emails')", async () => {
    await queue.send({ ok: 1 })
    await queue("emails").send({ to: "a@b.com" })
    expect(mockEnv.QUEUE.send).toHaveBeenCalledTimes(1)
    expect(mockEnv.EMAILS_QUEUE.send).toHaveBeenCalledTimes(1)
  })

  it("vectorize works as primary and callable secondary vectorize('products')", async () => {
    const p = await vectorize.query([0.1, 0.2])
    const s = await vectorize("products").query([0.1, 0.2])
    expect(p.matches[0]?.id).toBe("primary")
    expect(s.matches[0]?.id).toBe("products")
  })
})
