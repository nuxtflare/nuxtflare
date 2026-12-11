import { mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect, vi, beforeEach } from "vite-plus/test"

// Stub virtual modules used by ai.ts
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import { findToolFiles } from "../src/utils/tools"

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeTmpDir(name: string): string {
  const dir = join(tmpdir(), `flare-tools-test-${name}-${Date.now()}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

function makeLayer(cwd: string) {
  return { cwd, config: { rootDir: cwd } }
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("Zero-Config Agent Tools (server/tools/)", () => {
  let tmpBase: string

  beforeEach(() => {
    tmpBase = makeTmpDir("suite")
  })

  it("returns empty array when server/tools/ does not exist", () => {
    const layer = makeLayer(tmpBase)
    const tools = findToolFiles([layer])
    expect(tools).toEqual([])
  })

  it("discovers all .ts tool files in server/tools/", () => {
    const toolsDir = join(tmpBase, "server", "tools")
    mkdirSync(toolsDir, { recursive: true })
    writeFileSync(
      join(toolsDir, "search.ts"),
      `export const searchDocs = defineTool({ description: "Search", execute: async () => [] })`,
    )
    writeFileSync(
      join(toolsDir, "weather.ts"),
      `export const getWeather = defineTool({ description: "Weather", execute: async () => ({}) })`,
    )
    writeFileSync(join(toolsDir, "README.md"), "# Tools") // non-TS file — should be ignored

    const tools = findToolFiles([makeLayer(tmpBase)])
    const names = tools.map((t) => t.name).sort()
    expect(names).toContain("search")
    expect(names).toContain("weather")
    expect(names).not.toContain("README")
    expect(tools.length).toBe(2)
  })

  it("ignores .d.ts declaration files", () => {
    const toolsDir = join(tmpBase, "server", "tools")
    mkdirSync(toolsDir, { recursive: true })
    writeFileSync(join(toolsDir, "search.ts"), `export const searchDocs = {}`)
    writeFileSync(join(toolsDir, "search.d.ts"), `export declare const searchDocs: any`)

    const tools = findToolFiles([makeLayer(tmpBase)])
    expect(tools.length).toBe(1)
  })

  it("converts kebab-case filenames to camelCase tool names", () => {
    const toolsDir = join(tmpBase, "server", "tools")
    mkdirSync(toolsDir, { recursive: true })
    writeFileSync(join(toolsDir, "search-docs.ts"), `export const searchDocs = {}`)
    writeFileSync(join(toolsDir, "get-weather-data.ts"), `export const getWeatherData = {}`)

    const tools = findToolFiles([makeLayer(tmpBase)])
    const names = tools.map((t) => t.name).sort()
    expect(names).toContain("searchDocs")
    expect(names).toContain("getWeatherData")
  })

  it("later layers override earlier layers for same filename", () => {
    const baseDir = makeTmpDir("base")
    const extDir = makeTmpDir("ext")

    mkdirSync(join(baseDir, "server", "tools"), { recursive: true })
    mkdirSync(join(extDir, "server", "tools"), { recursive: true })

    writeFileSync(join(baseDir, "server", "tools", "search.ts"), `// base layer`)
    writeFileSync(join(extDir, "server", "tools", "search.ts"), `// ext layer`)

    const tools = findToolFiles([makeLayer(baseDir), makeLayer(extDir)])
    const searchTools = tools.filter((t) => t.name === "search")
    expect(searchTools.length).toBe(1)
    // ext layer file wins (later layer)
    expect(searchTools[0].file.replace(/\\/g, "/")).toContain(extDir.replace(/\\/g, "/"))
  })

  it("importPath uses forward slashes and strips extension", () => {
    const toolsDir = join(tmpBase, "server", "tools")
    mkdirSync(toolsDir, { recursive: true })
    writeFileSync(join(toolsDir, "my-tool.ts"), `export const myTool = {}`)

    const [tool] = findToolFiles([makeLayer(tmpBase)])
    expect(tool.importPath).not.toMatch(/\.ts$/)
    expect(tool.importPath).not.toMatch(/\\/)
    expect(tool.importPath).toMatch(/\//)
  })
  it("re-exports findToolFiles from the main module entry", async () => {
    const mod = await import("../src/module")
    expect(typeof mod.findToolFiles).toBe("function")
  }, 15000)
})

describe("Global Tool Registry (registerGlobalTool / getGlobalTool / getGlobalTools)", () => {
  beforeEach(() => {
    // Clear the global registry between tests
    const g = globalThis as any
    delete g["__flare_tool_registry__"]
  })

  it("registers and retrieves a tool by name", async () => {
    const { registerGlobalTool, getGlobalTool } = await import("../src/runtime/server/utils/ai")
    const tool = { name: "ping", description: "Ping test", execute: async () => "pong" }
    registerGlobalTool("ping", tool)
    const retrieved = getGlobalTool("ping")
    expect(retrieved).toBeDefined()
    expect(retrieved!.description).toBe("Ping test")
  })

  it("listGlobalTools returns all registered tools as a record", async () => {
    const { registerGlobalTool, listGlobalTools } = await import("../src/runtime/server/utils/ai")
    registerGlobalTool("toolA", { description: "A", execute: async () => "a" })
    registerGlobalTool("toolB", { description: "B", execute: async () => "b" })
    const all = listGlobalTools()
    expect(Object.keys(all)).toContain("toolA")
    expect(Object.keys(all)).toContain("toolB")
  })

  it("getGlobalTool returns undefined for unregistered name", async () => {
    const { getGlobalTool } = await import("../src/runtime/server/utils/ai")
    expect(getGlobalTool("does-not-exist")).toBeUndefined()
  })

  it("registerGlobalTool sets tool.name to the registry key if not provided", async () => {
    const { registerGlobalTool, getGlobalTool } = await import("../src/runtime/server/utils/ai")
    registerGlobalTool("myTool", { description: "My tool", execute: async () => null })
    const tool = getGlobalTool("myTool")
    expect(tool!.name).toBe("myTool")
  })
})
