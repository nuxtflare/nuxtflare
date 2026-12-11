import type { AgentTool } from "../../../types"
import type {
  McpServerDefinition,
  McpTool,
  McpResource,
  McpClient,
  McpClientOptions,
  McpJsonRpcRequest,
  McpJsonRpcResponse,
} from "../../types/mcp"

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeOkResponse(id: string | number | null | undefined, result: any): McpJsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, result }
}

function makeErrorResponse(
  id: string | number | null | undefined,
  code: number,
  message: string,
  data?: any,
): McpJsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message, data } }
}

function getAvailableTools(toolsInput?: Record<string, AgentTool> | AgentTool[]): AgentTool[] {
  if (toolsInput) {
    return Array.isArray(toolsInput) ? toolsInput : Object.values(toolsInput)
  }
  const g = globalThis as any
  const registry = g["__flare_tool_registry__"]
  if (registry && registry instanceof Map) {
    return Array.from(registry.values())
  }
  return []
}

/**
 * Converts NuxtFlare AgentTool array or record to MCP tool descriptors.
 *
 * @example
 *   const mcpTools = agentToolsToMcpTools({ search: defineTool({ ... }) })
 */
export function agentToolsToMcpTools(
  tools: Record<string, AgentTool> | AgentTool[] | undefined,
): McpTool[] {
  if (!tools) return []

  const toolList: AgentTool[] = Array.isArray(tools) ? tools : Object.values(tools)

  return toolList.map((tool) => ({
    name: tool.name || "unknown",
    description: tool.description,
    inputSchema: tool.parameters || { type: "object", properties: {} },
  }))
}

// ─── defineMcpServer ──────────────────────────────────────────────────────────

/**
 * Creates an edge MCP (Model Context Protocol) server as an H3/Nuxt event handler.
 *
 * The returned handler can be used directly in a Nuxt server route:
 *
 * @example
 *   ;```ts
 *   // server/routes/mcp.post.ts
 *   export default defineMcpServer({
 *     name: "my-mcp",
 *     version: "1.0.0",
 *     tools: {
 *       search: defineTool({
 *         description: "Search the database",
 *         parameters: { type: "object", properties: { q: { type: "string" } } },
 *         execute: async ({ q }) => db.search(q),
 *       }),
 *     },
 *   })
 *   ```
 */
export function defineMcpServer(
  definition: McpServerDefinition,
): (event: any) => Promise<Response> {
  return async (event: any): Promise<Response> => {
    // ── Authorization hook ───────────────────────────────────────────────────
    if (definition.authorize) {
      let allowed = false
      try {
        allowed = await definition.authorize(event)
      } catch {
        allowed = false
      }
      if (!allowed) {
        const errBody: McpJsonRpcResponse = makeErrorResponse(null, -32001, "Unauthorized")
        return new Response(JSON.stringify(errBody), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      }
    }

    // ── Parse JSON-RPC request body ──────────────────────────────────────────
    let req: McpJsonRpcRequest
    try {
      // Support H3/Nuxt readBody, raw node, or plain Request
      if (typeof event?.node?.req?.on === "function") {
        // Node.js stream: collect body
        const body = await new Promise<string>((resolve, reject) => {
          let data = ""
          event.node.req.on("data", (chunk: any) => {
            data += chunk.toString()
          })
          event.node.req.on("end", () => resolve(data))
          event.node.req.on("error", reject)
        })
        req = JSON.parse(body) as McpJsonRpcRequest
      } else if (event?._body !== undefined) {
        req = typeof event._body === "string" ? JSON.parse(event._body) : event._body
      } else if (typeof event?.request?.json === "function") {
        req = await event.request.json()
      } else if (typeof event?.json === "function") {
        req = await event.json()
      } else {
        req = event as McpJsonRpcRequest
      }
    } catch {
      const errBody = makeErrorResponse(null, -32700, "Parse error")
      return new Response(JSON.stringify(errBody), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })
    }

    if (!req || req.jsonrpc !== "2.0" || !req.method) {
      const errBody = makeErrorResponse(req?.id, -32600, "Invalid Request")
      return new Response(JSON.stringify(errBody), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })
    }

    const { id, method, params } = req

    // ── Method dispatch ──────────────────────────────────────────────────────
    try {
      switch (method) {
        // ── initialize ──────────────────────────────────────────────────────
        case "initialize": {
          return jsonRpc(
            makeOkResponse(id, {
              protocolVersion: "2024-11-05",
              capabilities: {
                tools: {},
                resources: {},
                prompts: {},
              },
              serverInfo: {
                name: definition.name,
                version: definition.version ?? "1.0.0",
              },
              ...(definition.instructions ? { instructions: definition.instructions } : {}),
            }),
          )
        }

        // ── tools/list ───────────────────────────────────────────────────────
        case "tools/list": {
          const tools = agentToolsToMcpTools(getAvailableTools(definition.tools))
          return jsonRpc(makeOkResponse(id, { tools }))
        }

        // ── tools/call ───────────────────────────────────────────────────────
        case "tools/call": {
          const p = (params && typeof params === "object" ? params : {}) as Record<string, any>
          const toolName: string = String(p.name ?? "")
          const toolArgs: Record<string, any> = (p.arguments as Record<string, any>) ?? {}

          const toolList = getAvailableTools(definition.tools)

          const tool = toolList.find((t) => t.name === toolName)

          if (!tool) {
            return jsonRpc(makeErrorResponse(id, -32602, `Tool not found: ${toolName}`))
          }

          try {
            const result = await tool.execute(toolArgs)
            const content =
              typeof result === "string"
                ? [{ type: "text", text: result }]
                : [{ type: "text", text: JSON.stringify(result) }]
            return jsonRpc(makeOkResponse(id, { content }))
          } catch (err: any) {
            return jsonRpc(
              makeErrorResponse(
                id,
                -32603,
                `Tool execution failed: ${err?.message ?? String(err)}`,
              ),
            )
          }
        }

        // ── resources/list ───────────────────────────────────────────────────
        case "resources/list": {
          const resources = (definition.resources ?? []).map((r) => ({
            uri: r.uri,
            name: r.name,
            description: r.description,
            mimeType: r.mimeType,
          }))
          return jsonRpc(makeOkResponse(id, { resources }))
        }

        // ── resources/read ───────────────────────────────────────────────────
        case "resources/read": {
          const p = (params && typeof params === "object" ? params : {}) as Record<string, any>
          const uri: string = String(p.uri ?? "")
          const resource = (definition.resources ?? []).find((r) => r.uri === uri)

          if (!resource) {
            return jsonRpc(makeErrorResponse(id, -32602, `Resource not found: ${uri}`))
          }

          if (!resource.read) {
            return jsonRpc(makeErrorResponse(id, -32602, `Resource is not readable: ${uri}`))
          }

          const contents = await resource.read(uri, event)
          const text = typeof contents === "string" ? contents : JSON.stringify(contents)
          return jsonRpc(
            makeOkResponse(id, {
              contents: [{ uri, mimeType: resource.mimeType ?? "text/plain", text }],
            }),
          )
        }

        // ── prompts/list ─────────────────────────────────────────────────────
        case "prompts/list": {
          const prompts = (definition.prompts ?? []).map((p) => ({
            name: p.name,
            description: p.description,
            arguments: p.arguments ?? [],
          }))
          return jsonRpc(makeOkResponse(id, { prompts }))
        }

        // ── prompts/get ──────────────────────────────────────────────────────
        case "prompts/get": {
          const p = (params && typeof params === "object" ? params : {}) as Record<string, any>
          const promptName: string = String(p.name ?? "")
          const promptArgs: Record<string, string> = (p.arguments as Record<string, string>) ?? {}
          const prompt = (definition.prompts ?? []).find((p) => p.name === promptName)

          if (!prompt) {
            return jsonRpc(makeErrorResponse(id, -32602, `Prompt not found: ${promptName}`))
          }

          if (!prompt.get) {
            return jsonRpc(
              makeErrorResponse(id, -32602, `Prompt has no get handler: ${promptName}`),
            )
          }

          const raw = await prompt.get(promptArgs, event)
          // Normalize to messages array
          const messages = typeof raw === "string" ? [{ role: "user", content: raw }] : raw
          return jsonRpc(makeOkResponse(id, { messages }))
        }

        // ── ping ─────────────────────────────────────────────────────────────
        case "ping": {
          return jsonRpc(makeOkResponse(id, {}))
        }

        // ── unknown method ───────────────────────────────────────────────────
        default: {
          return jsonRpc(makeErrorResponse(id, -32601, `Method not found: ${method}`))
        }
      }
    } catch (err: any) {
      return jsonRpc(
        makeErrorResponse(id, -32603, `Internal error: ${err?.message ?? String(err)}`),
      )
    }
  }
}

function jsonRpc(body: McpJsonRpcResponse): Response {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
  })
}

// ─── createMcpClient ──────────────────────────────────────────────────────────

let _mcpClientIdCounter = 0

/**
 * Creates a typed MCP client that sends JSON-RPC 2.0 requests to a remote MCP server.
 *
 * @example
 *   ;```ts
 *   const client = createMcpClient("https://mcp.example.com/api/mcp")
 *   const tools = await client.getTools()
 *   const result = await client.callTool("search", { q: "hello" })
 *   ```
 */
export function createMcpClient(url: string, options: McpClientOptions = {}): McpClient {
  const { headers: extraHeaders = {}, timeoutMs } = options

  async function rpc(method: string, params?: any): Promise<any> {
    const id = ++_mcpClientIdCounter
    const body: McpJsonRpcRequest = { jsonrpc: "2.0", id, method, params }

    const fetchOptions: RequestInit = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    }

    if (timeoutMs && typeof AbortController !== "undefined") {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      fetchOptions.signal = controller.signal
      try {
        const res = await fetch(url, fetchOptions)
        clearTimeout(timer)
        const json: McpJsonRpcResponse = await res.json()
        if (json.error) throw new Error(json.error.message)
        return json.result
      } catch (err) {
        clearTimeout(timer)
        throw err
      }
    } else {
      const res = await fetch(url, fetchOptions)
      const json: McpJsonRpcResponse = await res.json()
      if (json.error) throw new Error(json.error.message)
      return json.result
    }
  }

  return {
    async listTools(): Promise<McpTool[]> {
      const result = await rpc("tools/list")
      return (result?.tools ?? []) as McpTool[]
    },

    async getTools(): Promise<Record<string, AgentTool>> {
      const mcpTools = await this.listTools()
      const record: Record<string, AgentTool> = {}
      for (const t of mcpTools) {
        const toolName = t.name
        const tool: AgentTool = {
          name: toolName,
          description: t.description ?? "",
          parameters: t.inputSchema ?? { type: "object", properties: {} },
          execute: (args?: Record<string, any>) => this.callTool(toolName, args),
        }
        record[toolName] = tool
      }
      return record
    },

    async callTool(name: string, args?: Record<string, any>): Promise<any> {
      const result = await rpc("tools/call", { name, arguments: args ?? {} })
      // Unwrap text content if present
      if (Array.isArray(result?.content)) {
        const textContent = result.content.find((c: any) => c.type === "text")
        if (textContent) {
          try {
            return JSON.parse(textContent.text)
          } catch {
            return textContent.text
          }
        }
      }
      return result
    },

    async listResources(): Promise<McpResource[]> {
      const result = await rpc("resources/list")
      return (result?.resources ?? []) as McpResource[]
    },

    async readResource(uri: string): Promise<string> {
      const result = await rpc("resources/read", { uri })
      const contents = result?.contents ?? []
      if (contents.length > 0) return contents[0].text ?? ""
      return ""
    },

    async ping(): Promise<boolean> {
      try {
        await rpc("ping")
        return true
      } catch {
        return false
      }
    },
  }
}

/** Alias for {@link createMcpClient}. */
export const useMcpClient = createMcpClient
