import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import {
  generateImage,
  textToImage,
  generateSpeech,
  textToSpeech,
  transcribeAudio,
  speechToText,
  generateText,
  generateObject,
  streamText,
  embedText,
  similaritySearch,
} from "./server/utils/ai"
import type {
  AiBinding,
  AiOptions,
  NuxtFlareAI,
  GenerateImageOptions,
  GenerateImageResult,
  GenerateSpeechOptions,
  GenerateSpeechResult,
  TranscribeAudioInput,
  TranscribeAudioOptions,
  TranscribeAudioResult,
  StreamTextOptions,
  GenerateObjectOptions,
  GenerateObjectResult,
} from "./types/ai"
import type { CFEvent } from "./types/index"

export type {
  AiBinding,
  AiOptions,
  NuxtFlareAI,
  GenerateImageOptions,
  GenerateImageResult,
  GenerateSpeechOptions,
  GenerateSpeechResult,
  TranscribeAudioInput,
  TranscribeAudioOptions,
  TranscribeAudioResult,
  StreamTextOptions,
  GenerateObjectOptions,
  GenerateObjectResult,
} from "./types/ai"

export {
  generateImage,
  textToImage,
  generateSpeech,
  textToSpeech,
  transcribeAudio,
  speechToText,
  generateText,
  generateObject,
  streamText,
  embedText,
  similaritySearch,
}

/**
 * Returns the raw Cloudflare Workers AI binding from the active environment.
 *
 * @param bindingName Optional Cloudflare AI binding name (defaults to 'AI')
 * @param event Optional event context
 */
export function getAIBinding(bindingName?: string, event?: CFEvent): AiBinding {
  const resolvedBinding = resolveRuntimeBinding("ai", bindingName, "AI")
  const env = getCloudflareEnv(event)
  const binding = env[resolvedBinding]

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare Workers AI binding "${resolvedBinding}" was not found. ` +
        `Check your wrangler.json or FLARE_AI_BINDING environment variable.`,
    )
  }

  return binding as AiBinding
}

/** Creates a typed Workers AI client for a specific binding and optional event. */
export function createAI(bindingName?: string, event?: CFEvent): NuxtFlareAI {
  const resolvedBinding = resolveRuntimeBinding("ai", bindingName, "AI")

  const getAI = () => getAIBinding(resolvedBinding, event)

  return {
    run: <T = any>(model: string, inputs: Record<string, any>, options?: AiOptions): Promise<T> => {
      const gateway =
        (globalThis as any).process?.env?.CLOUDFLARE_AI_GATEWAY ||
        (globalThis as any).process?.env?.AI_GATEWAY
      const finalOptions =
        gateway && !options?.gateway?.id
          ? {
              ...options,
              gateway: { id: gateway, skipCache: options?.gateway?.skipCache ?? false },
            }
          : options
      return getAI().run(model, inputs, finalOptions) as Promise<T>
    },
    raw: (bName?: string): AiBinding => {
      return getAIBinding(bName || resolvedBinding, event)
    },
    generateImage: (options: string | GenerateImageOptions): Promise<GenerateImageResult> => {
      const opts: GenerateImageOptions =
        typeof options === "string" ? { prompt: options } : { ...options }
      if (!opts.binding) opts.binding = resolvedBinding
      if (!opts.event) opts.event = event
      return generateImage(opts)
    },
    textToImage: (options: string | GenerateImageOptions): Promise<GenerateImageResult> => {
      const opts: GenerateImageOptions =
        typeof options === "string" ? { prompt: options } : { ...options }
      if (!opts.binding) opts.binding = resolvedBinding
      if (!opts.event) opts.event = event
      return textToImage(opts)
    },
    generateSpeech: (options: string | GenerateSpeechOptions): Promise<GenerateSpeechResult> => {
      const opts: GenerateSpeechOptions =
        typeof options === "string" ? { text: options } : { ...options }
      if (!opts.binding) opts.binding = resolvedBinding
      if (!opts.event) opts.event = event
      return generateSpeech(opts)
    },
    textToSpeech: (options: string | GenerateSpeechOptions): Promise<GenerateSpeechResult> => {
      const opts: GenerateSpeechOptions =
        typeof options === "string" ? { text: options } : { ...options }
      if (!opts.binding) opts.binding = resolvedBinding
      if (!opts.event) opts.event = event
      return textToSpeech(opts)
    },
    transcribeAudio: (
      options: TranscribeAudioInput | TranscribeAudioOptions,
    ): Promise<TranscribeAudioResult> => {
      const opts: TranscribeAudioOptions =
        typeof options === "object" &&
        options !== null &&
        "audio" in options &&
        !ArrayBuffer.isView(options) &&
        !(options instanceof ArrayBuffer) &&
        !(typeof Blob !== "undefined" && options instanceof Blob)
          ? { ...(options as TranscribeAudioOptions) }
          : { audio: options as TranscribeAudioInput }
      if (!opts.binding) opts.binding = resolvedBinding
      if (!opts.event) opts.event = event
      return transcribeAudio(opts)
    },
    speechToText: (
      options: TranscribeAudioInput | TranscribeAudioOptions,
    ): Promise<TranscribeAudioResult> => {
      const opts: TranscribeAudioOptions =
        typeof options === "object" &&
        options !== null &&
        "audio" in options &&
        !ArrayBuffer.isView(options) &&
        !(options instanceof ArrayBuffer) &&
        !(typeof Blob !== "undefined" && options instanceof Blob)
          ? { ...(options as TranscribeAudioOptions) }
          : { audio: options as TranscribeAudioInput }
      if (!opts.binding) opts.binding = resolvedBinding
      if (!opts.event) opts.event = event
      return speechToText(opts)
    },
    generateText: (options: StreamTextOptions): Promise<string> => {
      return generateText({ binding: resolvedBinding, event, ...options })
    },
    generateObject: <T = any>(
      options: GenerateObjectOptions<T>,
    ): Promise<GenerateObjectResult<T>> => {
      return generateObject({ binding: resolvedBinding, event, ...options })
    },
    streamText: (options: StreamTextOptions): Promise<Response> => {
      return streamText({ binding: resolvedBinding, event, ...options })
    },
    embed: (
      text: string | string[],
      options?: { model?: string; binding?: string },
    ): Promise<number[][]> => {
      return embedText(text, { binding: resolvedBinding, event: event as any, ...options })
    },
    similaritySearch: (indexName: string, query: string, options?: any): Promise<any[]> => {
      return similaritySearch(indexName, query, { binding: resolvedBinding, event, ...options })
    },
  }
}

/**
 * Access a typed Cloudflare Workers AI client.
 *
 * @param bindingName Optional Cloudflare AI binding name (defaults to 'AI')
 * @param event Optional event context
 */
export const useAI: (bindingName?: string, event?: CFEvent) => NuxtFlareAI = createAI

/** Auto-imported `ai` instance for direct Cloudflare Workers AI operations. */
export const ai: NuxtFlareAI = new Proxy({} as NuxtFlareAI, {
  get(_target, prop) {
    if (prop === "raw") {
      return (bindingName?: string) => getAIBinding(bindingName)
    }
    const instance = createAI()
    const val = (instance as any)[prop]
    if (typeof val === "function") {
      return val.bind(instance)
    }
    return val
  },
})

export { useChat, useAgentChat } from "./app/composables/chat"
export type { UseChatOptions, UseAgentChatOptions } from "./app/composables/chat"
export { useAIStream, useVectorSearch, useEmbeddings } from "./app/composables/ai"
export type {
  UseAIStreamOptions,
  UseVectorSearchOptions,
  UseEmbeddingsOptions,
} from "./app/composables/ai"
