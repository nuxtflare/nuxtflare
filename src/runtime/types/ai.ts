import type {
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
} from "../../types"

export type {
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
}

export interface AiOptions {
  /** Optional Cloudflare AI Gateway routing options */
  gateway?: {
    id: string
    skipCache?: boolean
    cacheTtl?: number
  }
  /** Additional driver or provider-specific options */
  [key: string]: unknown
}

export interface AiBinding {
  /**
   * Runs an inference task against the specified model.
   *
   * @param model Model identifier, e.g. `@cf/meta/llama-3.1-8b-instruct`
   * @param inputs Inputs required by the model (prompt, messages, text, etc.)
   * @param options Optional AI Gateway or inference options
   */
  run(model: string, inputs: Record<string, unknown>, options?: AiOptions): Promise<unknown>
}

export interface NuxtFlareAI {
  /**
   * Run an inference task using Cloudflare Workers AI.
   *
   * @param model Model identifier, e.g. `@cf/meta/llama-3.1-8b-instruct` or
   *   `@cf/baai/bge-base-en-v1.5`
   * @param inputs Inputs required by the model (prompt, messages, text, etc.)
   * @param options Optional AI Gateway or inference options
   */
  run<T = unknown>(model: string, inputs: Record<string, unknown>, options?: AiOptions): Promise<T>

  /** Access the raw underlying Cloudflare Workers AI binding. */
  raw(bindingName?: string): AiBinding

  /**
   * Generate an image from a text prompt or options using Cloudflare Workers AI.
   *
   * @default model "@cf/black-forest-labs/flux-1-schnell"
   */
  generateImage(options: string | GenerateImageOptions): Promise<GenerateImageResult>

  /** Alias for `generateImage`. */
  textToImage(options: string | GenerateImageOptions): Promise<GenerateImageResult>

  /**
   * Generate spoken audio from text using Cloudflare Workers AI.
   *
   * @default model "@cf/meta/mms-tts-eng"
   */
  generateSpeech(options: string | GenerateSpeechOptions): Promise<GenerateSpeechResult>

  /** Alias for `generateSpeech`. */
  textToSpeech(options: string | GenerateSpeechOptions): Promise<GenerateSpeechResult>

  /**
   * Transcribe speech audio to text using Cloudflare Workers AI Whisper.
   *
   * @default model "@cf/openai/whisper"
   */
  transcribeAudio(
    options: TranscribeAudioInput | TranscribeAudioOptions,
  ): Promise<TranscribeAudioResult>

  /** Alias for `transcribeAudio`. */
  speechToText(
    options: TranscribeAudioInput | TranscribeAudioOptions,
  ): Promise<TranscribeAudioResult>

  /** Generate complete text from a prompt or chat messages. */
  generateText(options: StreamTextOptions): Promise<string>

  /**
   * Generate a structured object from a prompt using Cloudflare Workers AI constrained JSON schema
   * decoding and validation.
   *
   * @example
   *   ;```ts
   *   import { z } from "zod"
   *   const user = await ai.generateObject({
   *     prompt: "Extract: Jane Doe, 32, likes reading and tennis",
   *     schema: z.object({
   *       name: z.string(),
   *       age: z.number(),
   *       hobbies: z.array(z.string()),
   *     }),
   *   })
   *   console.log(user.object.name) // "Jane Doe"
   *   ```
   */
  generateObject<T = unknown>(options: GenerateObjectOptions<T>): Promise<GenerateObjectResult<T>>

  /** Stream text generation as a Server-Sent Events response. */
  streamText(options: StreamTextOptions): Promise<Response>

  /** Generate vector embeddings for text. */
  embed(
    text: string | string[],
    options?: { model?: string; binding?: string },
  ): Promise<number[][]>

  /** Performs vector similarity search using Cloudflare Vectorize. */
  similaritySearch(
    indexName: string,
    query: string,
    options?: Record<string, unknown>,
  ): Promise<unknown[]>
}
