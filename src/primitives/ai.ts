import { addImports, addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { resolveBindingName } from "../utils/bindings"

export async function setupAI(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (options.ai) {
    process.env.FLARE_DEFAULT_AI_BINDING = resolveBindingName("ai")
  }

  // 9. Cloudflare Workers AI Auto-Imports
  if (options.ai) {
    addImports([
      {
        name: "useAIStream",
        from: resolver.resolve("./runtime/app/composables/ai"),
      },
      {
        name: "useVectorSearch",
        from: resolver.resolve("./runtime/app/composables/ai"),
      },
      {
        name: "useEmbeddings",
        from: resolver.resolve("./runtime/app/composables/ai"),
      },
    ])

    const aiRuntime = resolver.resolve("./runtime/ai")
    addServerImports([
      {
        name: "ai",
        from: aiRuntime,
      },
      {
        name: "useAI",
        from: aiRuntime,
      },
      {
        name: "getAIBinding",
        from: aiRuntime,
      },
    ])

    if (!options.agents) {
      addServerImports([
        { name: "generateImage", from: resolver.resolve("./runtime/server/utils/ai") },
        { name: "textToImage", from: resolver.resolve("./runtime/server/utils/ai") },
        { name: "generateSpeech", from: resolver.resolve("./runtime/server/utils/ai") },
        { name: "textToSpeech", from: resolver.resolve("./runtime/server/utils/ai") },
        { name: "transcribeAudio", from: resolver.resolve("./runtime/server/utils/ai") },
        { name: "speechToText", from: resolver.resolve("./runtime/server/utils/ai") },
        { name: "generateText", from: resolver.resolve("./runtime/server/utils/ai") },
        { name: "generateObject", from: resolver.resolve("./runtime/server/utils/ai") },
        { name: "streamText", from: resolver.resolve("./runtime/server/utils/ai") },
        { name: "embedText", from: resolver.resolve("./runtime/server/utils/ai") },
        { name: "similaritySearch", from: resolver.resolve("./runtime/server/utils/ai") },
      ])
    }
  }
}
