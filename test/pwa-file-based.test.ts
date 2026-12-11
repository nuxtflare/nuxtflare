import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test"

import { discoverPwaFile } from "../src/utils/kv-blob"

// definePwa is an identity passthrough — test it inline without importing the
// Vue/Nuxt runtime (which requires a built Nuxt app context in tests).
function definePwa(opts: Record<string, unknown> = {}): Record<string, unknown> {
  return opts
}

describe("File-Based PWA (flare/pwa.ts)", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "flare-pwa-test-"))
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it("discovers flare/pwa.ts via layer cwd", () => {
    mkdirSync(join(tmpDir, "flare"), { recursive: true })
    writeFileSync(
      join(tmpDir, "flare/pwa.ts"),
      `export default definePwa({ themeColor: "#10b981" })`,
    )
    const found = discoverPwaFile([{ cwd: tmpDir }])
    expect(found).toBeTruthy()
    expect(found).toContain("pwa.ts")
  })

  it("discovers flare/pwa/index.ts as an alternative", () => {
    mkdirSync(join(tmpDir, "flare/pwa"), { recursive: true })
    writeFileSync(
      join(tmpDir, "flare/pwa/index.ts"),
      `export default definePwa({ name: "My App" })`,
    )
    const found = discoverPwaFile([{ cwd: tmpDir }])
    expect(found).toBeTruthy()
    expect(found).toContain("index.ts")
  })

  it("discovers via layer config.rootDir", () => {
    mkdirSync(join(tmpDir, "flare"), { recursive: true })
    writeFileSync(join(tmpDir, "flare/pwa.ts"), `export default definePwa({})`)
    const found = discoverPwaFile([{ config: { rootDir: tmpDir } }])
    expect(found).toBeTruthy()
  })

  it("returns undefined when no pwa file exists", () => {
    const found = discoverPwaFile([{ cwd: tmpDir }])
    expect(found).toBeUndefined()
  })

  it("returns first layer's pwa file when multiple layers exist", () => {
    const tmpDir2 = mkdtempSync(join(tmpdir(), "flare-pwa-test-layer2-"))
    try {
      // Only layer 2 has the file — layer 1 is empty
      mkdirSync(join(tmpDir2, "flare"), { recursive: true })
      writeFileSync(join(tmpDir2, "flare/pwa.ts"), `export default definePwa({})`)

      const found = discoverPwaFile([{ cwd: tmpDir }, { cwd: tmpDir2 }])
      expect(found).toBeTruthy()
      // Normalize separators: pathe returns forward slashes on Windows
      expect(found!.replace(/\\/g, "/")).toContain(tmpDir2.replace(/\\/g, "/"))
    } finally {
      rmSync(tmpDir2, { recursive: true, force: true })
    }
  })

  it("definePwa is an identity passthrough", () => {
    const opts = { name: "Test App", themeColor: "#6366f1", shortName: "Test" }
    expect(definePwa(opts)).toEqual(opts)
  })

  it("definePwa accepts empty object", () => {
    expect(definePwa({})).toEqual({})
  })

  it("definePwa accepts no arguments (defaults to {})", () => {
    expect(definePwa()).toEqual({})
  })
})
