import { addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, BotsOptions } from "../types"
import { findBotFiles } from "../utils/bots"

export async function setupBots(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const botsConfig = (typeof options.bots === "object" ? options.bots : {}) as BotsOptions
  const layers = nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }]
  const botFiles = findBotFiles(layers, botsConfig)

  const isExplicitlyDisabled = options.bots === false
  const shouldEnable =
    !isExplicitlyDisabled &&
    (options.bots === true || typeof options.bots === "object" || botFiles.length > 0)

  if (!shouldEnable) return

  const basePath = (botsConfig.path || "/api/bots").replace(/\/$/, "")

  const rc = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<string, any>
  rc.flare = rc.flare || {}
  rc.flare.bots = {
    enabled: true,
    path: basePath,
    discovered: botFiles.map((b) => b.name),
  }

  // Server utilities auto-imports for bot handlers and webhooks
  addServerImports([
    { name: "defineBotHandler", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "verifyWebhookSignature", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "sendTelegramMessage", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "sendSlackMessage", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "sendWhatsAppMessage", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "verifySlackSignature", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "verifyGitHubWebhookSignature", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "verifyDiscordSignature", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "verifyTelegramSecret", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "verifyWhatsAppSignature", from: resolver.resolve("./runtime/server/utils/bots") },
  ])
}
