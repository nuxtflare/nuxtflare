import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test"

import { defineVectorize } from "../src/runtime/vectorize"
import { discoverVectorize } from "../src/utils/vectorize"

describe("File-Based Vectorize (flare/vectorize/)", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "flare-vectorize-test-"))
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it("returns empty array when flare/vectorize/ does not exist", () => {
    expect(discoverVectorize([{ cwd: tmpDir }])).toEqual([])
  })

  it("discovers primary flare/vectorize/index.ts with VECTORIZE binding", () => {
    mkdirSync(join(tmpDir, "flare/vectorize"), { recursive: true })
    writeFileSync(
      join(tmpDir, "flare/vectorize/index.ts"),
      `export default defineVectorize({
        dimensions: 768,
        metric: "cosine",
      })`,
    )

    const result = discoverVectorize([{ cwd: tmpDir }])
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      name: "default",
      isPrimary: true,
      binding: "VECTORIZE",
      dimensions: 768,
      metric: "cosine",
    })
  })

  it("discovers secondary flare/vectorize/products.ts with PRODUCTS_VECTORIZE binding", () => {
    mkdirSync(join(tmpDir, "flare/vectorize"), { recursive: true })
    writeFileSync(
      join(tmpDir, "flare/vectorize/products.ts"),
      `export default defineVectorize({
        indexName: "store-products-v2",
        dimensions: 1024,
        metric: "dot-product",
      })`,
    )

    const result = discoverVectorize([{ cwd: tmpDir }])
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      name: "products",
      isPrimary: false,
      binding: "PRODUCTS_VECTORIZE",
      indexName: "store-products-v2",
      dimensions: 1024,
      metric: "dot-product",
    })
  })

  it("supports custom binding override", () => {
    mkdirSync(join(tmpDir, "flare/vectorize"), { recursive: true })
    writeFileSync(
      join(tmpDir, "flare/vectorize/docs.ts"),
      `export default defineVectorize({
        binding: "DOCS_EMBEDDINGS",
      })`,
    )

    const result = discoverVectorize([{ cwd: tmpDir }])
    expect(result[0]?.binding).toBe("DOCS_EMBEDDINGS")
    expect(result[0]?.indexName).toBe("docs")
  })

  it("defineVectorize is an identity passthrough", () => {
    const cfg = defineVectorize({ dimensions: 768, metric: "euclidean" })
    expect(cfg).toEqual({ dimensions: 768, metric: "euclidean" })
  })

  it("discovers vectorize indexes from options.vectorize string[] and Record", () => {
    const fromArray = discoverVectorize([{ cwd: tmpDir }], { vectorize: ["products", "docs"] })
    expect(fromArray).toHaveLength(2)
    expect(fromArray.map((v) => v.binding)).toEqual(["PRODUCTS_VECTORIZE", "DOCS_VECTORIZE"])

    const fromRecord = discoverVectorize([{ cwd: tmpDir }], {
      vectorize: {
        products: { binding: "PROD_VEC", dimensions: 768, metric: "cosine" },
      },
    })
    expect(fromRecord).toHaveLength(1)
    expect(fromRecord[0]?.binding).toBe("PROD_VEC")
    expect(fromRecord[0]?.dimensions).toBe(768)
    expect(fromRecord[0]?.metric).toBe("cosine")
  })
})
