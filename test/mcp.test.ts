import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test"

// Mock virtual modules before any imports
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import {
  defineMcpServer,
  createMcpClient,
  agentToolsToMcpTools,
} from "../src/runtime/server/utils/mcp"
import type { McpTool, McpClient } from "../src/runtime/types/mcp"
import type { AgentTool } from "../src/types"

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeEvent(body: any): any {
  const json = JSON.stringify(body)
  return {
    _body: json,
    jsonrpc: undefined,
    // Simulate an event object with a _body field
  }
}

async function callHandler(handler: (e: any) => Promise<Response>, body: any): Promise<any> {
  const event = makeEvent(body)
  const res = await handler(event)
  return res.json()
}

function makeTool(name: string, result: any): AgentTool {
  return {
    name,
    description: `Tool: ${name}`,
    parameters: { type: "object", properties: { q: { type: "string" } } },
    execute: async (_args: any) => result,
  }
}

// ─── agentToolsToMcpTools ─────────────────────────────────────────────────────

describe("agentToolsToMcpTools", () => {
  it("converts array of AgentTools to McpTool[]", () => {
    const tools: AgentTool[] = [makeTool("search", "results"), makeTool("summarize", "summary")]
    const mcpTools = agentToolsToMcpTools(tools)
    expect(mcpTools).toHaveLength(2)
    expect(mcpTools[0].name).toBe("search")
    expect(mcpTools[0].description).toBe("Tool: search")
    expect(mcpTools[0].inputSchema).toMatchObject({ type: "object" })
    expect(mcpTools[1].name).toBe("summarize")
  })

  it("converts record of AgentTools to McpTool[]", () => {
    const tools: Record<string, AgentTool> = {
      search: makeTool("search", "results"),
      translate: makeTool("translate", "translated"),
    }
    const mcpTools = agentToolsToMcpTools(tools)
    expect(mcpTools).toHaveLength(2)
    const names = mcpTools.map((t) => t.name)
    expect(names).toContain("search")
    expect(names).toContain("translate")
  })

  it("returns empty array when tools is undefined", () => {
    expect(agentToolsToMcpTools(undefined)).toEqual([])
  })

  it("returns empty array for empty array input", () => {
    expect(agentToolsToMcpTools([])).toEqual([])
  })

  it("returns empty array for empty record input", () => {
    expect(agentToolsToMcpTools({})).toEqual([])
  })

  it("uses empty inputSchema when tool has no parameters", () => {
    const tool: AgentTool = {
      name: "ping",
      description: "Pings something",
      execute: async () => "pong",
    }
    const [mcpTool] = agentToolsToMcpTools([tool])
    expect(mcpTool.inputSchema).toEqual({ type: "object", properties: {} })
  })
})

// ─── defineMcpServer ──────────────────────────────────────────────────────────

describe("defineMcpServer", () => {
  const tools: Record<string, AgentTool> = {
    greet: makeTool("greet", "Hello, world!"),
    add: {
      name: "add",
      description: "Adds two numbers",
      parameters: {
        type: "object",
        properties: { a: { type: "number" }, b: { type: "number" } },
      },
      execute: async ({ a, b }: any) => a + b,
    },
    boom: {
      name: "boom",
      description: "Always throws",
      execute: async () => {
        throw new Error("kaboom")
      },
    },
  }

  const resources = [
    {
      uri: "flare://schema",
      name: "DB Schema",
      description: "Database schema",
      mimeType: "text/plain",
      read: async (_uri: string) => "CREATE TABLE users ...",
    },
  ]

  const prompts = [
    {
      name: "summarize",
      description: "Summarize text",
      arguments: [{ name: "text", required: true }],
      get: async ({ text }: Record<string, string>) => [
        { role: "user", content: `Please summarize: ${text}` },
      ],
    },
    {
      name: "greet-prompt",
      description: "Greet someone",
      arguments: [{ name: "name", required: true }],
      get: async ({ name }: Record<string, string>) => `Hello ${name}!`,
    },
  ]

  let handler: (e: any) => Promise<Response>

  beforeEach(() => {
    handler = defineMcpServer({
      name: "test-mcp",
      version: "2.0.0",
      instructions: "Test MCP server",
      tools,
      resources,
      prompts,
    })
  })

  // ── initialize ────────────────────────────────────────────────────────────

  it("responds to initialize with correct protocol version and capabilities", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
    })
    expect(res.result.protocolVersion).toBe("2024-11-05")
    expect(res.result.serverInfo.name).toBe("test-mcp")
    expect(res.result.serverInfo.version).toBe("2.0.0")
    expect(res.result.capabilities).toMatchObject({
      tools: {},
      resources: {},
      prompts: {},
    })
    expect(res.result.instructions).toBe("Test MCP server")
    expect(res.error).toBeUndefined()
  })

  it("includes default version 1.0.0 when not specified", async () => {
    const h = defineMcpServer({ name: "minimal-mcp" })
    const res = await callHandler(h, { jsonrpc: "2.0", id: 1, method: "initialize" })
    expect(res.result.serverInfo.version).toBe("1.0.0")
  })

  // ── tools/list ────────────────────────────────────────────────────────────

  it("responds to tools/list with correct McpTool shape", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    })
    expect(res.result.tools).toBeInstanceOf(Array)
    expect(res.result.tools.length).toBe(3)
    const greet = res.result.tools.find((t: McpTool) => t.name === "greet")
    expect(greet).toBeDefined()
    expect(greet.description).toBe("Tool: greet")
    expect(greet.inputSchema).toMatchObject({ type: "object" })
  })

  it("returns empty tools array when no tools defined", async () => {
    const h = defineMcpServer({ name: "no-tools-mcp" })
    const res = await callHandler(h, { jsonrpc: "2.0", id: 2, method: "tools/list" })
    expect(res.result.tools).toEqual([])
  })

  // ── tools/call ────────────────────────────────────────────────────────────

  it("executes a tool and returns result", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "greet", arguments: {} },
    })
    expect(res.error).toBeUndefined()
    expect(res.result.content).toBeInstanceOf(Array)
    expect(res.result.content[0].type).toBe("text")
    expect(res.result.content[0].text).toBe("Hello, world!")
  })

  it("executes add tool with arguments and returns JSON result", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "add", arguments: { a: 7, b: 3 } },
    })
    expect(res.error).toBeUndefined()
    expect(res.result.content[0].text).toBe("10")
  })

  it("returns JSON-RPC error for unknown tool", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "nonexistent", arguments: {} },
    })
    expect(res.result).toBeUndefined()
    expect(res.error).toBeDefined()
    expect(res.error.code).toBe(-32602)
    expect(res.error.message).toMatch(/not found/i)
  })

  it("returns execution error when tool throws", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "boom", arguments: {} },
    })
    expect(res.error).toBeDefined()
    expect(res.error.code).toBe(-32603)
    expect(res.error.message).toMatch(/kaboom/)
  })

  // ── resources/list ────────────────────────────────────────────────────────

  it("responds to resources/list with resource descriptors", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 7,
      method: "resources/list",
    })
    expect(res.result.resources).toHaveLength(1)
    expect(res.result.resources[0].uri).toBe("flare://schema")
    expect(res.result.resources[0].name).toBe("DB Schema")
    expect(res.result.resources[0].mimeType).toBe("text/plain")
  })

  // ── resources/read ────────────────────────────────────────────────────────

  it("reads a resource by URI and returns its contents", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 8,
      method: "resources/read",
      params: { uri: "flare://schema" },
    })
    expect(res.error).toBeUndefined()
    expect(res.result.contents[0].text).toBe("CREATE TABLE users ...")
    expect(res.result.contents[0].uri).toBe("flare://schema")
  })

  it("returns error for unknown resource URI", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 9,
      method: "resources/read",
      params: { uri: "flare://unknown" },
    })
    expect(res.error).toBeDefined()
    expect(res.error.code).toBe(-32602)
  })

  // ── prompts/list ──────────────────────────────────────────────────────────

  it("responds to prompts/list with prompt descriptors", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 10,
      method: "prompts/list",
    })
    expect(res.result.prompts).toHaveLength(2)
    const summarize = res.result.prompts.find((p: any) => p.name === "summarize")
    expect(summarize.description).toBe("Summarize text")
    expect(summarize.arguments).toHaveLength(1)
    expect(summarize.arguments[0].name).toBe("text")
  })

  // ── prompts/get ───────────────────────────────────────────────────────────

  it("gets a prompt and returns messages array", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 11,
      method: "prompts/get",
      params: { name: "summarize", arguments: { text: "The quick brown fox" } },
    })
    expect(res.error).toBeUndefined()
    expect(res.result.messages).toBeInstanceOf(Array)
    expect(res.result.messages[0].role).toBe("user")
    expect(res.result.messages[0].content).toContain("quick brown fox")
  })

  it("normalizes string return from prompt.get into messages array", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 12,
      method: "prompts/get",
      params: { name: "greet-prompt", arguments: { name: "Alice" } },
    })
    expect(res.error).toBeUndefined()
    expect(res.result.messages).toBeInstanceOf(Array)
    expect(res.result.messages[0].content).toBe("Hello Alice!")
    expect(res.result.messages[0].role).toBe("user")
  })

  it("returns error for unknown prompt name", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 13,
      method: "prompts/get",
      params: { name: "nonexistent" },
    })
    expect(res.error).toBeDefined()
    expect(res.error.code).toBe(-32602)
  })

  // ── ping ──────────────────────────────────────────────────────────────────

  it("responds to ping with empty result", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 14,
      method: "ping",
    })
    expect(res.error).toBeUndefined()
    expect(res.result).toEqual({})
  })

  // ── unknown method ────────────────────────────────────────────────────────

  it("returns Method not found error for unknown method", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 15,
      method: "foo/bar",
    })
    expect(res.error).toBeDefined()
    expect(res.error.code).toBe(-32601)
  })

  // ── authorize hook ────────────────────────────────────────────────────────

  it("authorize returning false causes 401 response", async () => {
    const authHandler = defineMcpServer({
      name: "protected-mcp",
      authorize: async () => false,
    })
    const event = makeEvent({ jsonrpc: "2.0", id: 1, method: "ping" })
    const res = await authHandler(event)
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error.code).toBe(-32001)
  })

  it("authorize returning true allows the request", async () => {
    const authHandler = defineMcpServer({
      name: "protected-mcp",
      authorize: async () => true,
    })
    const res = await callHandler(authHandler, { jsonrpc: "2.0", id: 1, method: "ping" })
    expect(res.error).toBeUndefined()
    expect(res.result).toEqual({})
  })

  // ── parse error ───────────────────────────────────────────────────────────

  it("returns 400 on invalid JSON body", async () => {
    // Simulate a broken body by passing raw string event
    const event = { _body: "not-json" }
    const res = await handler(event as any)
    expect(res.status).toBe(400)
  })

  it("preserves request id in error responses", async () => {
    const res = await callHandler(handler, {
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: { name: "nonexistent", arguments: {} },
    })
    expect(res.id).toBe(99)
  })
})

// ─── createMcpClient ──────────────────────────────────────────────────────────

describe("createMcpClient", () => {
  let fetchMock: ReturnType<typeof vi.fn>

  function mockFetch(result: any) {
    fetchMock = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ jsonrpc: "2.0", id: 1, result }),
    })
    vi.stubGlobal("fetch", fetchMock)
  }

  function mockFetchError(err: Error) {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(err))
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("listTools() sends tools/list RPC and returns McpTool array", async () => {
    const mcpTools: McpTool[] = [
      { name: "search", description: "Search", inputSchema: { type: "object", properties: {} } },
    ]
    mockFetch({ tools: mcpTools })

    const client = createMcpClient("https://mcp.example.com/api")
    const tools = await client.listTools()

    expect(fetchMock).toHaveBeenCalledOnce()
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.method).toBe("tools/list")
    expect(tools).toEqual(mcpTools)
  })

  it("callTool() sends tools/call and unwraps text content", async () => {
    mockFetch({
      content: [{ type: "text", text: "42" }],
    })
    const client = createMcpClient("https://mcp.example.com/api")
    const result = await client.callTool("add", { a: 1, b: 41 })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.method).toBe("tools/call")
    expect(body.params).toMatchObject({ name: "add", arguments: { a: 1, b: 41 } })
    expect(result).toBe(42)
  })

  it("callTool() returns raw text string when not parseable JSON", async () => {
    mockFetch({
      content: [{ type: "text", text: "hello world" }],
    })
    const client = createMcpClient("https://mcp.example.com/api")
    const result = await client.callTool("greet", {})
    expect(result).toBe("hello world")
  })

  it("getTools() returns record of AgentTool whose execute calls callTool", async () => {
    const mcpTools: McpTool[] = [
      { name: "echo", description: "Echo back", inputSchema: { type: "object", properties: {} } },
    ]
    // First call → listTools
    // Second call → tools/call from execute
    fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        json: () => Promise.resolve({ jsonrpc: "2.0", id: 1, result: { tools: mcpTools } }),
      })
      .mockResolvedValueOnce({
        json: () =>
          Promise.resolve({
            jsonrpc: "2.0",
            id: 2,
            result: { content: [{ type: "text", text: '"echoed"' }] },
          }),
      })
    vi.stubGlobal("fetch", fetchMock)

    const client = createMcpClient("https://mcp.example.com/api")
    const tools = await client.getTools()

    expect(tools).toHaveProperty("echo")
    expect(tools.echo.name).toBe("echo")
    expect(tools.echo.description).toBe("Echo back")
    expect(typeof tools.echo.execute).toBe("function")

    const result = await tools.echo.execute({ msg: "hello" })
    expect(result).toBe("echoed")

    const callBody = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(callBody.method).toBe("tools/call")
    expect(callBody.params.name).toBe("echo")
  })

  it("listResources() calls resources/list and returns resources array", async () => {
    const resources = [{ uri: "schema://db", name: "DB Schema" }]
    mockFetch({ resources })
    const client = createMcpClient("https://mcp.example.com/api")
    const result = await client.listResources()
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.method).toBe("resources/list")
    expect(result).toEqual(resources)
  })

  it("readResource() calls resources/read and returns text", async () => {
    mockFetch({
      contents: [{ uri: "schema://db", text: "CREATE TABLE ...", mimeType: "text/plain" }],
    })
    const client = createMcpClient("https://mcp.example.com/api")
    const text = await client.readResource("schema://db")
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.method).toBe("resources/read")
    expect(body.params.uri).toBe("schema://db")
    expect(text).toBe("CREATE TABLE ...")
  })

  it("ping() returns true when server responds successfully", async () => {
    mockFetch({})
    const client = createMcpClient("https://mcp.example.com/api")
    const ok = await client.ping()
    expect(ok).toBe(true)
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.method).toBe("ping")
  })

  it("ping() returns false on network error", async () => {
    mockFetchError(new Error("ECONNREFUSED"))
    const client = createMcpClient("https://mcp.example.com/api")
    const ok = await client.ping()
    expect(ok).toBe(false)
  })

  it("passes custom headers with every request", async () => {
    mockFetch({})
    const client = createMcpClient("https://mcp.example.com/api", {
      headers: { Authorization: "Bearer secret-token" },
    })
    await client.ping()
    const reqHeaders = fetchMock.mock.calls[0][1].headers
    expect(reqHeaders.Authorization).toBe("Bearer secret-token")
  })

  it("throws when server returns a JSON-RPC error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        json: () =>
          Promise.resolve({
            jsonrpc: "2.0",
            id: 1,
            error: { code: -32602, message: "Invalid params" },
          }),
      }),
    )
    const client = createMcpClient("https://mcp.example.com/api")
    await expect(client.listTools()).rejects.toThrow("Invalid params")
  })
})
