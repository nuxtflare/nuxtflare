import { addServerImports } from "@nuxt/kit"
import type { createResolver } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"

export async function setupServerUtils(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
): Promise<void> {
  // NuxtFlare Server Configuration Utilities Auto-Imports
  addServerImports([
    { name: "getNuxtFlareConfig", from: resolver.resolve("./runtime/server/utils/config") },
    { name: "useNuxtFlareConfig", from: resolver.resolve("./runtime/server/utils/config") },
    { name: "defineBotHandler", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "verifyWebhookSignature", from: resolver.resolve("./runtime/server/utils/bots") },
    { name: "createRAGPipeline", from: resolver.resolve("./runtime/server/utils/rag") },
    { name: "splitTextIntoChunks", from: resolver.resolve("./runtime/server/utils/rag") },
    { name: "createAutoRag", from: resolver.resolve("./runtime/server/utils/rag") },
    { name: "useAutoRag", from: resolver.resolve("./runtime/server/utils/rag") },
    { name: "autorag", from: resolver.resolve("./runtime/server/utils/rag") },
    {
      name: "defineScheduledTask",
      from: resolver.resolve("./runtime/server/utils/scheduled-task"),
    },
    { name: "withLock", from: resolver.resolve("./runtime/server/utils/lock") },
    { name: "acquireLock", from: resolver.resolve("./runtime/server/utils/lock") },
    { name: "releaseLock", from: resolver.resolve("./runtime/server/utils/lock") },
    { name: "useServiceBinding", from: resolver.resolve("./runtime/service") },
    { name: "getServiceBinding", from: resolver.resolve("./runtime/service") },
    { name: "createServiceClient", from: resolver.resolve("./runtime/service") },
    { name: "createEventStream", from: resolver.resolve("./runtime/server/utils/sse") },
    { name: "defineEventStream", from: resolver.resolve("./runtime/server/utils/sse") },
    { name: "defineEmailHandler", from: resolver.resolve("./runtime/server/utils/email-inbound") },
  ])
}
