import type { AgentTool } from "../../types"

export interface McpJsonRpcRequest {
  jsonrpc: "2.0"
  id?: string | number | null
  method: string
  params?: unknown
}

export interface McpJsonRpcResponse {
  jsonrpc: "2.0"
  id?: string | number | null
  result?: unknown
  error?: McpJsonRpcError
}

export interface McpJsonRpcError {
  code: number
  message: string
  data?: unknown
}

export interface McpTool {
  name: string
  description?: string
  inputSchema: Record<string, unknown>
}

export interface McpResource {
  uri: string
  name: string
  description?: string
  mimeType?: string
  read?: (
    uri: string,
    context?: unknown,
  ) => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
}

export interface McpPromptArgument {
  name: string
  description?: string
  required?: boolean
}

export interface McpPrompt {
  name: string
  description?: string
  arguments?: McpPromptArgument[]
  get?: (
    args: Record<string, string>,
    context?: unknown,
  ) => Promise<{ role: string; content: string }[]> | { role: string; content: string }[] | string
}

export interface McpServerDefinition {
  /** Name of the MCP server. */
  name: string

  /** Version string, e.g. "1.0.0". */
  version?: string

  /** Instructions or system prompt explaining what this MCP server provides. */
  instructions?: string

  /** Available tools provided by this MCP server. */
  tools?: Record<string, AgentTool> | AgentTool[]

  /** Read-only contextual resources exposed by this MCP server (e.g. database schemas, docs). */
  resources?: McpResource[]

  /** Prompt templates exposed by this MCP server. */
  prompts?: McpPrompt[]

  /** Optional authorization hook to validate client requests. */
  authorize?: (event: unknown) => Promise<boolean> | boolean
}

export interface McpClientOptions {
  /** Custom headers sent with MCP requests (e.g. Authorization token). */
  headers?: Record<string, string>
  /** Timeout in milliseconds. */
  timeoutMs?: number
}

export interface McpClient {
  /** Fetch all available tools from the remote MCP server as NuxtFlare AgentTool objects. */
  getTools(): Promise<Record<string, AgentTool>>
  /** List raw tool descriptors from the remote MCP server. */
  listTools(): Promise<McpTool[]>
  /** Call a remote tool by name. */
  callTool(name: string, args?: Record<string, unknown>): Promise<unknown>
  /** List resources from remote MCP server. */
  listResources(): Promise<McpResource[]>
  /** Read a resource by URI from remote MCP server. */
  readResource(uri: string): Promise<string>
  /** Ping the remote MCP server to check connectivity. */
  ping(): Promise<boolean>
}
