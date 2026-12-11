/**
 * Zero-config agent demo: server/agents/assistant.ts
 *
 * This file is auto-discovered by flare and registered in the global agent registry. No explicit
 * registration or Nuxt plugin wiring needed.
 *
 * `listGlobalTools()` pulls in every export from server/tools/ automatically.
 */

export default defineAgent({
  name: "assistant",
  model: "@cf/meta/llama-3.1-8b-instruct",
  system: `You are a helpful playground assistant with access to weather and
geocoding tools. When asked about weather, always use the getWeather tool.
Keep answers concise and friendly.`,
  // Inherit all tools registered via server/tools/ — zero additional wiring
  tools: listGlobalTools(),
  maxSteps: 5,
})
