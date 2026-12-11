import { mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect, vi, beforeEach } from "vite-plus/test"

// Stub virtual modules used by ai.ts
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import { registerGlobalTool } from "../src/runtime/server/utils/ai"
import { defineMcpServer } from "../src/runtime/server/utils/mcp"
import { findJobFiles } from "../src/utils/jobs"
import { findMcpFiles } from "../src/utils/mcp"

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeTmpDir(name: string): string {
  const dir = join(tmpdir(), `flare-mcp-test-${name}-${Date.now()}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

function makeLayer(cwd: string) {
  return { cwd, config: { rootDir: cwd } }
}

async function callMcpHandler(handler: (event: any) => Promise<Response>, payload: any) {
  const bodyText = JSON.stringify(payload)
  const event = {
    _body: bodyText,
    request: {
      json: async () => payload,
      text: async () => bodyText,
    },
  }
  const res = await handler(event)
  return await res.json()
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("Zero-Config MCP Server Discovery (server/mcp/)", () => {
  let tmpBase: string

  beforeEach(() => {
    tmpBase = makeTmpDir("discovery")
  })

  it("returns empty array when neither server/mcp.ts nor server/mcp/ exists", () => {
    const layer = makeLayer(tmpBase)
    const servers = findMcpFiles([layer])
    expect(servers).toEqual([])
  })

  it("discovers single file server/mcp.ts and routes to /mcp", () => {
    const serverDir = join(tmpBase, "server")
    mkdirSync(serverDir, { recursive: true })
    writeFileSync(join(serverDir, "mcp.ts"), "export default defineMcpServer({ name: 'root' })")

    const servers = findMcpFiles([makeLayer(tmpBase)])
    expect(servers.length).toBe(1)
    expect(servers[0].name).toBe("default")
    expect(servers[0].route).toBe("/mcp")
  })

  it("discovers server/mcp/index.ts and routes to /mcp", () => {
    const mcpDir = join(tmpBase, "server", "mcp")
    mkdirSync(mcpDir, { recursive: true })
    writeFileSync(join(mcpDir, "index.ts"), "export default defineMcpServer({ name: 'main' })")

    const servers = findMcpFiles([makeLayer(tmpBase)])
    expect(servers.length).toBe(1)
    expect(servers[0].name).toBe("default")
    expect(servers[0].route).toBe("/mcp")
  })

  it("discovers named MCP servers and routes them to /mcp/<name>", () => {
    const mcpDir = join(tmpBase, "server", "mcp")
    mkdirSync(mcpDir, { recursive: true })
    writeFileSync(join(mcpDir, "db.ts"), "export default defineMcpServer({ name: 'db' })")
    writeFileSync(join(mcpDir, "docs.ts"), "export default defineMcpServer({ name: 'docs' })")
    writeFileSync(join(mcpDir, "README.md"), "# MCP")

    const servers = findMcpFiles([makeLayer(tmpBase)])
    const names = servers.map((s) => s.name).sort()
    expect(names).toEqual(["db", "docs"])
    expect(servers.find((s) => s.name === "db")?.route).toBe("/mcp/db")
    expect(servers.find((s) => s.name === "docs")?.route).toBe("/mcp/docs")
  })

  it("strips HTTP method suffixes e.g. tools.post.ts -> tools", () => {
    const mcpDir = join(tmpBase, "server", "mcp")
    mkdirSync(mcpDir, { recursive: true })
    writeFileSync(
      join(mcpDir, "tools.post.ts"),
      "export default defineMcpServer({ name: 'tools' })",
    )

    const servers = findMcpFiles([makeLayer(tmpBase)])
    expect(servers.length).toBe(1)
    expect(servers[0].name).toBe("tools")
    expect(servers[0].route).toBe("/mcp/tools")
  })

  it("respects custom base path option", () => {
    const mcpDir = join(tmpBase, "server", "mcp")
    mkdirSync(mcpDir, { recursive: true })
    writeFileSync(join(mcpDir, "index.ts"), "export default {}")
    writeFileSync(join(mcpDir, "tools.ts"), "export default {}")

    const servers = findMcpFiles([makeLayer(tmpBase)], { path: "/api/mcp" })
    expect(servers.find((s) => s.name === "default")?.route).toBe("/api/mcp")
    expect(servers.find((s) => s.name === "tools")?.route).toBe("/api/mcp/tools")
  })

  it("later layers override earlier layers for same server name", () => {
    const baseDir = makeTmpDir("base")
    const extDir = makeTmpDir("ext")

    mkdirSync(join(baseDir, "server", "mcp"), { recursive: true })
    mkdirSync(join(extDir, "server", "mcp"), { recursive: true })

    writeFileSync(join(baseDir, "server", "mcp", "tools.ts"), "// base")
    writeFileSync(join(extDir, "server", "mcp", "tools.ts"), "// ext")

    const servers = findMcpFiles([makeLayer(baseDir), makeLayer(extDir)])
    expect(servers.length).toBe(1)
    expect(servers[0].file.replace(/\\/g, "/")).toContain(extDir.replace(/\\/g, "/"))
  })

  it("re-exports findMcpFiles from the main module entry", async () => {
    const mod = await import("../src/module")
    expect(typeof mod.findMcpFiles).toBe("function")
  })
})

describe("Zero-Config MCP Tool Inheritance", () => {
  beforeEach(() => {
    const g = globalThis as any
    delete g["__flare_tool_registry__"]
  })

  it("automatically exposes tools from global registry when definition.tools is omitted", async () => {
    // Register a global tool simulating server/tools/
    registerGlobalTool("calculateTax", {
      name: "calculateTax",
      description: "Calculates sales tax",
      parameters: {
        type: "object",
        properties: { amount: { type: "number" } },
        required: ["amount"],
      },
      execute: async ({ amount }: { amount: number }) => ({ tax: amount * 0.1 }),
    })

    // Create MCP server without explicit tools
    const handler = defineMcpServer({
      name: "auto-mcp",
      version: "1.0.0",
    })

    // tools/list should discover calculateTax from the registry
    const listRes = await callMcpHandler(handler, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    })

    expect(listRes.result.tools).toBeInstanceOf(Array)
    expect(listRes.result.tools.length).toBe(1)
    expect(listRes.result.tools[0].name).toBe("calculateTax")
    expect(listRes.result.tools[0].description).toBe("Calculates sales tax")

    // tools/call should execute calculateTax
    const callRes = await callMcpHandler(handler, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "calculateTax",
        arguments: { amount: 100 },
      },
    })

    expect(callRes.result.content[0].text).toBe(JSON.stringify({ tax: 10 }))
  })
})

describe("Zero-Config Background Jobs Discovery (server/jobs/)", () => {
  let tmpBase: string

  beforeEach(() => {
    tmpBase = makeTmpDir("jobs")
  })

  it("discovers jobs files in server/jobs/ and derives job names", () => {
    const jobsDir = join(tmpBase, "server", "jobs")
    mkdirSync(jobsDir, { recursive: true })
    writeFileSync(
      join(jobsDir, "send-email.ts"),
      "export default defineJob('send-email', async () => {})",
    )
    writeFileSync(
      join(jobsDir, "process-image.ts"),
      "export default defineJob('process-image', async () => {})",
    )

    const jobs = findJobFiles([makeLayer(tmpBase)])
    const names = jobs.map((j) => j.name).sort()
    expect(names).toEqual(["process-image", "send-email"])
  })
})
