import { addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, McpOptions } from "../types"
import { findMcpFiles } from "../utils/mcp"

export async function setupMcp(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const mcpConfig = (typeof options.mcp === "object" ? options.mcp : {}) as McpOptions
  const layers = nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }]
  const mcpFiles = findMcpFiles(layers, mcpConfig)

  const isExplicitlyDisabled = options.mcp === false
  const shouldEnable =
    !isExplicitlyDisabled &&
    (options.mcp === true || typeof options.mcp === "object" || mcpFiles.length > 0)

  if (!shouldEnable) return

  const basePath = (mcpConfig.path || "/mcp").replace(/\/$/, "")

  const rc = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<string, any>
  rc.flare = rc.flare || {}
  rc.flare.mcp = {
    enabled: true,
    path: basePath || "/mcp",
    discovered: mcpFiles.map((m) => m.name),
  }

  // Server utilities auto-imports for MCP server and client
  addServerImports([
    { name: "defineMcpServer", from: resolver.resolve("./runtime/server/utils/mcp") },
    { name: "createMcpClient", from: resolver.resolve("./runtime/server/utils/mcp") },
    { name: "useMcpClient", from: resolver.resolve("./runtime/server/utils/mcp") },
    { name: "agentToolsToMcpTools", from: resolver.resolve("./runtime/server/utils/mcp") },
  ])
}
