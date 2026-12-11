/**
 * Zero-config MCP server demo: server/mcp/index.ts
 *
 * Mounted at POST /mcp automatically by flare (server/mcp/ convention). No tools specified — the
 * server inherits the full global tool registry from server/tools/ (getWeather, geocode, …)
 * automatically.
 *
 * Compatible with any MCP client (Claude Desktop, Cursor, Continue, etc.)
 */

export default defineMcpServer({
  name: "playground-mcp",
  version: "1.0.0",
  description: "Playground MCP server — exposes all tools registered via server/tools/",

  // No `tools` key needed: defineMcpServer falls back to the global tool
  // registry when tools is omitted, inheriting every server/tools/ export.

  // Optional: restrict access to requests that carry a valid token
  // authorize: async (event) => {
  //   const token = getRequestHeader(event, "authorization")
  //   return token === `Bearer ${useRuntimeConfig().mcpSecret}`
  // },
})
