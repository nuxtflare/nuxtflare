export type AgentRole = "user" | "assistant" | "system" | "tool"

export interface AgentMessage {
  id?: string
  role: AgentRole
  content: string
  name?: string
  toolCalls?: Array<{ id: string; name: string; arguments: any }>
  toolCallId?: string
  createdAt?: number
}

export interface AgentTool<TParams = any, TResult = any> {
  name?: string
  description: string
  parameters?: Record<string, any>
  execute: (params: TParams, context?: any) => Promise<TResult> | TResult
}

export interface AgentContext {
  agentId: string
  agentName: string
  state: Record<string, any>
  setState: (state: Record<string, any>) => Promise<void>
  messages: AgentMessage[]
  saveMessages: (messages: AgentMessage[]) => Promise<void>
  tools: Record<string, AgentTool>
  env: Record<string, any>
  setAlarm: (timestamp: number | Date) => Promise<void>
}

export type AgentCapabilityMode = "read" | "write"

export interface AgentCapability {
  /** Unique capability identifier (e.g. `"kv"`, `"blob"`, `"db"`, `"browser"`). */
  id: string
  /** Permission mode scoped for this agent. @default "read" */
  mode: AgentCapabilityMode
  /** Optional prefix or table allowlist scoping what this capability can access. */
  scope?: string[] | string
  /** Tools automatically exposed to the agent by this capability. */
  tools: Record<string, AgentTool>
}

export interface AgentBudget {
  /** Maximum autonomous tool-execution steps per run. */
  maxSteps?: number
  /** Maximum total tokens (prompt + completion) allowed per run. */
  maxTotalTokens?: number
  /** Maximum output/completion tokens allowed per run. */
  maxOutputTokens?: number
}

export interface AgentChannel {
  /** Bot/channel provider reusing NuxtFlare's signature verifiers. */
  provider: BotProvider
  /** Optional event filter list (e.g. `["pull_request.opened"]`). */
  events?: string[]
  /** Optional environment variable name holding the webhook signing secret. */
  secretEnv?: string
  /** Optional custom channel event handler. */
  handler?: (ctx: BotContext) => Promise<any> | any
}

export type AgentAuthRule =
  | boolean
  | string
  | string[]
  | ((event: any) => boolean | Promise<boolean>)

export interface AgentDefinition {
  name: string
  description?: string
  model?: string
  system?: string
  tools?: Record<string, AgentTool> | AgentTool[]
  /** Per-agent auth / role / predicate guard. */
  auth?: AgentAuthRule
  /** Per-run step and token budget limits. */
  budget?: AgentBudget
  /** Scoped read/write capability bundles (e.g. `kvCapability({ mode: "read" })`). */
  capabilities?: AgentCapability[]
  /** Declarative inbound channels (e.g. `{ github: githubChannel(...) }`). */
  channels?: Record<string, AgentChannel>
  maxSteps?: number
  maxTokens?: number
  temperature?: number
  maxContextMessages?: number
  /** Cloudflare AI Gateway routing configuration */
  gateway?: AIGatewayOptions
  onMessage?: (
    message: AgentMessage,
    context: AgentContext,
  ) => Promise<string | void> | string | void
}

export interface AgentsOptions {
  /**
   * Cloudflare Durable Object binding name for agents.
   *
   * @default "FLARE_AGENT_DO"
   */
  binding?: string

  /**
   * Directory where agent files are located.
   *
   * @default "server/agents"
   */
  dir?: string

  /**
   * Default Workers AI model to use.
   *
   * @default "@cf/meta/llama-3.3-70b-instruct"
   */
  defaultModel?: string

  /**
   * Base API route path for agents.
   *
   * @default "/api/agents"
   */
  path?: string

  /**
   * Require active user session to access agent endpoints.
   *
   * @default false
   */
  requireAuth?: boolean

  /** Alias for `requireAuth`. */
  auth?: boolean

  /**
   * Maximum autonomous tool execution steps before stopping.
   *
   * @default 5
   */
  maxSteps?: number

  /**
   * Maximum messages preserved in context history sliding window.
   *
   * @default 30
   */
  maxContextMessages?: number

  /** Global Cloudflare AI Gateway configuration for all agent requests. */
  gateway?: AIGatewayOptions
}

// ══════════════════════════════════════════════════════════════════════════════
// Edge Bots & Webhooks Suite
// ══════════════════════════════════════════════════════════════════════════════

export type BotProvider = "telegram" | "slack" | "discord" | "github" | "whatsapp" | "generic"

export interface BotMessageSender {
  id: string
  name?: string
  username?: string
  avatarUrl?: string
}

export interface BotMessage {
  id: string
  text: string
  chatId: string
  channelId?: string
  sender?: BotMessageSender
  isCommand?: boolean
  command?: string
  args?: string[]
  raw?: any
}

export interface BotReplyOptions {
  text: string
  parseMode?: "HTML" | "Markdown" | "MarkdownV2"
  replyToMessageId?: string
  ephemeral?: boolean
  metadata?: Record<string, any>
  /**
   * Enable or customize RFC 2369 / RFC 8058 List-Unsubscribe headers for this message. Set alse to
   * disable for transactional emails (e.g. OTP, password reset).
   */
  unsubscribe?: boolean | { url?: string; email?: string }
  /**
   * Whether to check the suppression list before sending. Set alse to bypass suppression checks for
   * critical security or transactional emails.
   *
   * @default true
   */
  suppression?: boolean
}

export interface BotContext<TPayload = any> {
  provider: BotProvider
  event: any
  rawBody: string
  payload: TPayload
  message?: BotMessage
  query: Record<string, any>
  headers: Record<string, string | undefined>
  reply: (textOrOptions: string | BotReplyOptions) => Promise<any>
  agent: (agentName: string, id?: string) => any
}

export interface BotHandlerConfig<TPayload = any> {
  /** The bot/webhook provider platform */
  provider: BotProvider

  /**
   * Secret or token used to verify incoming webhook signatures:
   *
   * - Telegram: secret_token configured in setWebhook
   * - Slack: Signing Secret
   * - Discord: Public Key (hex string)
   * - GitHub: Webhook secret
   * - WhatsApp: Meta App Secret
   * - Generic: Secret token or HMAC secret
   */
  secret?: string

  /**
   * Bot API token or credentials for sending replies:
   *
   * - Telegram: Bot Token from @BotFather (`TELEGRAM_BOT_TOKEN`)
   * - Slack: Bot User OAuth Token `xoxb-...` (`SLACK_BOT_TOKEN`)
   * - Discord: Bot Token (`DISCORD_BOT_TOKEN`)
   * - WhatsApp: Meta System User Access Token (`WHATSAPP_ACCESS_TOKEN`)
   */
  botToken?: string

  /** Phone Number ID for WhatsApp Cloud API (falls back to `WHATSAPP_PHONE_NUMBER_ID`) */
  phoneNumberId?: string

  /**
   * Verify token for WhatsApp Cloud API GET challenge verification (falls back to
   * `WHATSAPP_VERIFY_TOKEN`)
   */
  verifyToken?: string

  /**
   * Optional name of a NuxtFlare agent to auto-wire. Incoming user messages are automatically sent
   * to this agent and the agent's response is dispatched back to the chat platform.
   */
  agent?: string

  /** Custom session ID resolver for auto-wired agents. Defaults to `(msg) => msg.chatId`. */
  agentSessionId?: (message: BotMessage, event: any) => string

  /** Custom hook called whenever a text message is received. */
  onMessage?: (ctx: BotContext<TPayload>) => Promise<any> | any

  /**
   * Custom hook called for any incoming platform event/action (e.g. Slack button clicks, GitHub
   * push).
   */
  onEvent?: (eventName: string, ctx: BotContext<TPayload>) => Promise<any> | any

  /** Custom signature verification validator if you wish to override the default verification. */
  verifySignature?: (event: any, rawBody: string) => Promise<boolean> | boolean
}

export interface BotsOptions {
  /**
   * Base route path for discovered bot webhook endpoints.
   *
   * @default "/api/bots"
   */
  path?: string

  /**
   * Custom directory to scan for bot handler files.
   *
   * @default "server/bots"
   */
  dir?: string
}

export interface McpOptions {
  /**
   * Base route path for discovered Model Context Protocol (MCP) servers.
   *
   * @default "/mcp"
   */
  path?: string

  /**
   * Custom directory to scan for MCP server definition files.
   *
   * @default "server/mcp"
   */
  dir?: string
}

// ══════════════════════════════════════════════════════════════════════════════
// High-Level Vectorize RAG Pipeline
// ══════════════════════════════════════════════════════════════════════════════

export interface ChunkOptions {
  /** Maximum number of characters per chunk (default: 800) */
  chunkSize?: number
  /** Number of characters of overlap between consecutive chunks (default: 100) */
  chunkOverlap?: number
  /**
   * Custom separator pattern or array of separators in priority order (default: ['\n\n', '\n', '.
   * ', ' '])
   */
  separators?: string[]
}

export interface RAGDocument {
  /** Unique document identifier */
  id: string
  /** Full text content of the document */
  text: string
  /** Optional metadata attached to every chunk of this document (e.g. title, url, author, category) */
  metadata?: Record<string, any>
  /** Optional namespace within the Vectorize index */
  namespace?: string
}

export interface RAGChunk {
  /** Unique chunk ID, e.g. `<docId>#chunk-<index>` */
  id: string
  /** The text slice of this chunk */
  text: string
  /** Parent document ID */
  documentId: string
  /** 0-based index of the chunk */
  chunkIndex: number
  /** Total number of chunks for this document */
  totalChunks: number
  /** Merged document and chunk metadata */
  metadata: Record<string, any>
}

export interface RAGPipelineConfig {
  /**
   * Vectorize index binding name.
   *
   * @default "VECTORIZE"
   */
  binding?: string

  /**
   * Workers AI binding name.
   *
   * @default "AI"
   */
  aiBinding?: string

  /**
   * Embedding model to use.
   *
   * @default "@cf/baai/bge-base-en-v1.5"
   */
  embeddingModel?: string

  /**
   * Generative LLM to use for answer generation.
   *
   * @default "@cf/meta/llama-3.3-70b-instruct"
   */
  llmModel?: string

  /** Default chunking parameters */
  chunking?: ChunkOptions

  /** Default namespace for this pipeline */
  namespace?: string

  /** Optional event context for binding resolution */
  event?: any
}

export interface RAGQueryOptions {
  /** Maximum number of top matching chunks to retrieve (default: 5) */
  topK?: number
  /** Minimum similarity score threshold (0.0 to 1.0) */
  minScore?: number
  /** Metadata filter object */
  filter?: Record<string, any>
  /** Namespace override */
  namespace?: string
  /** Event context */
  event?: any
}

export interface RAGChunkMatch extends RAGChunk {
  /** Similarity score (higher is more similar, typically 0.0 to 1.0) */
  score: number
}

export interface RAGContextResult {
  /** Formatted markdown context string ready to inject into prompt */
  contextText: string
  /** The matched chunks with scores and metadata */
  matches: RAGChunkMatch[]
}

export interface RAGAnswerOptions extends RAGQueryOptions {
  /** Custom system prompt instructions for answer generation */
  system?: string
  /** Temperature for generation (default: 0.2) */
  temperature?: number
  /** Maximum generation tokens */
  maxTokens?: number
}

export interface RAGAnswerResult {
  /** Generated answer text */
  answer: string
  /** Source chunks cited/used in answering */
  sources: RAGChunkMatch[]
  /** Query text */
  query: string
}

export interface RAGPipeline {
  /** Splits raw text into overlapping contextual chunks */
  chunkText(text: string, options?: ChunkOptions): string[]

  /** Ingests and indexes a single document into Vectorize */
  indexDocument(
    doc: RAGDocument,
    options?: { chunking?: ChunkOptions; event?: any },
  ): Promise<{ chunksIndexed: number; mutationId?: string }>

  /** Ingests and indexes multiple documents in batches */
  indexDocuments(
    docs: RAGDocument[],
    options?: { chunking?: ChunkOptions; batchSize?: number; event?: any },
  ): Promise<{ totalIndexed: number; totalChunks: number }>

  /** Deletes a document and all its chunks from the index */
  deleteDocument(documentId: string, options?: { maxChunks?: number; event?: any }): Promise<void>

  /** Searches for most relevant chunks matching the query text */
  query(queryText: string, options?: RAGQueryOptions): Promise<RAGChunkMatch[]>

  /** Retrieves matching chunks and formats them into an LLM context block */
  retrieveContext(queryText: string, options?: RAGQueryOptions): Promise<RAGContextResult>

  /** Directly answers a user question using grounded RAG retrieval + LLM synthesis */
  answer(queryText: string, options?: RAGAnswerOptions): Promise<RAGAnswerResult>

  /** Exports this pipeline as a typed tool for `defineAgent({ tools: { ... } })` */
  asTool(options?: {
    name?: string
    description?: string
    topK?: number
    minScore?: number
  }): AgentTool
}

export interface AutoRagIndexInput {
  id?: string
  text?: string
  title?: string
  metadata?: Record<string, any>
  namespace?: string
  /** If indexing an R2 file directly */
  key?: string
  bucket?: string
}

export type AutoRagIndexable =
  | string
  | AutoRagIndexInput
  | { text: string; [key: string]: any }
  | { key: string; text?: string; [key: string]: any }

export interface AutoRagIndexOptions {
  /** Document ID override (auto-generated if not provided) */
  id?: string
  /** Metadata to attach to all chunks */
  metadata?: Record<string, any>
  /** Vectorize namespace */
  namespace?: string
  /** Custom chunking config */
  chunking?: ChunkOptions
  /** Optional R2 bucket binding name or instance to read from if key is provided */
  bucket?: string
  /** Request event context */
  event?: any
}

export interface AutoRagIndexResult {
  documentId: string
  chunksIndexed: number
  mutationId?: string
}

export interface AutoRagSearchOptions extends RAGQueryOptions {
  /** Maximum number of top matching chunks (default: 5) */
  topK?: number
  /** Minimum similarity score threshold (0.0 to 1.0) */
  minScore?: number
  /** Metadata filter object */
  filter?: Record<string, any>
  /** Vectorize namespace */
  namespace?: string
  /** Request event context */
  event?: any
}

export interface AutoRagSearchResult {
  matches: RAGChunkMatch[]
  contextText: string
  totalCount: number
}

export interface AutoRagAnswerOptions extends RAGAnswerOptions {}

export interface AutoRagAnswerResult extends RAGAnswerResult {}

export interface AutoRagSyncR2Options {
  prefix?: string
  bucket?: string
  namespace?: string
  extensions?: string[]
  event?: any
}

export interface AutoRagSyncR2Result {
  indexedCount: number
  skippedCount: number
  errors?: string[]
}

export interface AutoRag {
  /**
   * Ingest and index raw text, a document object, or an R2 file into Vectorize with zero manual
   * pipelines.
   *
   * Automatically chunks text, computes embeddings via Workers AI GPU, and upserts into Vectorize.
   */
  index(input: AutoRagIndexable, options?: AutoRagIndexOptions): Promise<AutoRagIndexResult>

  /** Semantic vector search across indexed knowledge using Workers AI embeddings and Vectorize. */
  search(query: string, options?: AutoRagSearchOptions): Promise<AutoRagSearchResult>

  /** Directly answer a question using grounded RAG retrieval + LLM synthesis. */
  answer(query: string, options?: AutoRagAnswerOptions): Promise<AutoRagAnswerResult>

  /** Delete a document and all its chunks from the index. */
  delete(documentId: string, options?: { maxChunks?: number; event?: any }): Promise<void>

  /** Automatically sync and index text/markdown files stored in an R2 bucket into Vectorize. */
  syncR2(options?: AutoRagSyncR2Options): Promise<AutoRagSyncR2Result>

  /** Expose AutoRAG as a tool for autonomous agents. */
  asTool(options?: {
    name?: string
    description?: string
    topK?: number
    minScore?: number
  }): AgentTool
}

// ─── Workers AI Structured Outputs & Gateway ────────────────────────────────
export interface AIGatewayOptions {
  /** Cloudflare AI Gateway name or ID */
  id: string
  /** Skip cache lookup and fetch fresh generation */
  skipCache?: boolean
  /** Cache TTL in seconds */
  cacheTtl?: number
}

export interface StreamTextOptions {
  model?: string
  prompt?: string
  messages?: AgentMessage[]
  system?: string
  tools?: Record<string, AgentTool> | AgentTool[]
  maxSteps?: number
  maxTokens?: number
  temperature?: number
  binding?: string
  event?: any
  /** Optional Cloudflare AI Gateway routing */
  gateway?: AIGatewayOptions
}

export interface GenerateObjectOptions<T = any> {
  /**
   * The Workers AI model to use.
   *
   * @default "@cf/meta/llama-3.3-70b-instruct"
   */
  model?: string

  /** User prompt describing what to extract or generate. */
  prompt?: string

  /** Optional conversation messages list. */
  messages?: AgentMessage[]

  /** Optional system prompt to instruct the model. */
  system?: string

  /**
   * Zod schema (e.g. `z.object({...})`) or plain JSON Schema defining the expected output
   * structure.
   */
  schema: any

  /** Optional name for the JSON schema (default: "response"). */
  schemaName?: string

  /** Optional description for the schema to guide the model. */
  schemaDescription?: string

  /**
   * Sampling temperature.
   *
   * @default 0.1
   */
  temperature?: number

  /** Maximum generation tokens. */
  maxTokens?: number

  /** Cloudflare Workers AI binding override (default: "AI"). */
  binding?: string

  /** Event context for binding resolution. */
  event?: any

  /** Optional Cloudflare AI Gateway routing options. */
  gateway?: AIGatewayOptions

  /**
   * Extraction mode:
   *
   * - "auto": Uses native JSON schema constrained decoding if supported, with prompt fallback
   * - "json_schema": Strict Workers AI `response_format: { type: "json_schema", ... }`
   * - "json_object": Workers AI `response_format: { type: "json_object" }`
   * - "tool_call": Extraction via forced function/tool call
   *
   * @default "auto"
   */
  mode?: "auto" | "json_schema" | "json_object" | "tool_call"
}

export interface GenerateObjectResult<T = any> {
  /** The parsed and schema-validated JavaScript object. */
  object: T

  /** The raw JSON text returned by the model. */
  text: string

  /** Token usage statistics if provided by Workers AI / AI Gateway. */
  usage?: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
  }

  /** Reason why generation finished (e.g. "stop"). */
  finishReason?: string
}

export interface GenerateImageOptions {
  /** The text prompt describing the image to generate */
  prompt: string
  /** Negative prompt describing what to avoid in the generation */
  negativePrompt?: string
  /**
   * The model to use.
   *
   * @default "@cf/black-forest-labs/flux-1-schnell"
   * Other common options:
   * - "@cf/stabilityai/stable-diffusion-xl-base-1.0"
   * - "@cf/bytedance/stable-diffusion-xl-lightning"
   * - "@cf/runwayml/stable-diffusion-v1-5"
   */
  model?: string
  /** Number of diffusion steps (schnell default: 4, sdxl default: 20) */
  steps?: number
  /** Output image width (default: 1024 or 512 depending on model) */
  width?: number
  /** Output image height (default: 1024 or 512 depending on model) */
  height?: number
  /** Classifier-free guidance scale (for SDXL/SD1.5) */
  guidance?: number
  /** Random seed for reproducible generation */
  seed?: number
  /** Optional source image for image-to-image (img2img) tasks */
  image?: Uint8Array | ArrayBuffer | Blob | Array<number> | string
  /** Strength / denoising factor for image-to-image (0.0 to 1.0) */
  strength?: number
  /** Desired output format / MIME type */
  format?: "png" | "jpeg" | "webp"
  /** Binding name or override (defaults to "AI") */
  binding?: string
  /** Event context for binding resolution */
  event?: any
  /** Cloudflare AI Gateway options */
  gateway?: {
    id: string
    skipCache?: boolean
    cacheTtl?: number
  }
}

export interface GenerateImageResult {
  /** Binary bytes of the generated image */
  uint8Array: Uint8Array
  /** ArrayBuffer representation */
  arrayBuffer: ArrayBuffer
  /** Base64 string without data prefix */
  base64: string
  /** Ready-to-use data URL (e.g. data:image/png;base64,...) */
  dataUrl: string
  /** MIME type (e.g. "image/png" or "image/jpeg") */
  mimeType: string
  /** Width in pixels if specified/known */
  width?: number
  /** Height in pixels if specified/known */
  height?: number
  /** Returns a Web Standard Response with Content-Type and Cache-Control headers */
  toResponse(headers?: HeadersInit): Response
  /**
   * Persist this image directly to NuxtFlare's R2 Blob storage.
   *
   * @param key Blob path/key to save to (e.g. "generated/avatar.png")
   */
  saveToBlob(
    key: string,
    options?: { binding?: string; event?: any; contentType?: string },
  ): Promise<any>
}

export interface GenerateSpeechOptions {
  /** The text script to convert into spoken audio */
  text: string
  /**
   * The TTS model to use.
   *
   * @default "@cf/meta/mms-tts-eng"
   * Other common options:
   * - "@cf/myshell-ai/melotts-english"
   * - "@cf/meta/mms-tts-fra"
   * - "@cf/meta/mms-tts-spa"
   * - "@cf/meta/mms-tts-deu"
   */
  model?: string
  /** Language code (e.g. "en", "eng", "es", "fr", "de") */
  lang?: string
  /** Voice name or preset (for models that support multiple voices) */
  voice?: string
  /** Speech rate / speed multiplier (e.g. 1.0) */
  speed?: number
  /** Binding name override */
  binding?: string
  /** Event context */
  event?: any
  /** Cloudflare AI Gateway options */
  gateway?: {
    id: string
    skipCache?: boolean
    cacheTtl?: number
  }
}

export interface GenerateSpeechResult {
  /** Binary bytes of the generated audio */
  uint8Array: Uint8Array
  /** ArrayBuffer representation */
  arrayBuffer: ArrayBuffer
  /** Base64 string */
  base64: string
  /** Ready-to-use data URL (e.g. data:audio/wav;base64,...) */
  dataUrl: string
  /** Audio MIME type, e.g. "audio/wav" */
  mimeType: string
  /** Returns a Web Standard Response with Content-Type header */
  toResponse(headers?: HeadersInit): Response
  /** Persist directly to R2 Blob storage */
  saveToBlob(
    key: string,
    options?: { binding?: string; event?: any; contentType?: string },
  ): Promise<any>
}

export type TranscribeAudioInput = Uint8Array | ArrayBuffer | Blob | Array<number> | string

export interface TranscribeAudioOptions {
  /** Audio data as Uint8Array, ArrayBuffer, Blob, number array, or Base64 string */
  audio: TranscribeAudioInput
  /**
   * The STT model to use.
   *
   * @default "@cf/openai/whisper"
   * Other options:
   * - "@cf/openai/whisper-tiny-en"
   * - "@cf/openai/whisper-large-v3-turbo"
   */
  model?: string
  /** Language spoken in the audio (e.g. "en", "es", "fr", "de") */
  language?: string
  /** Task: 'transcribe' (default) or 'translate' (translates spoken audio into English) */
  task?: "transcribe" | "translate"
  /** Whether to generate word-level timestamp intervals */
  timestamps?: boolean
  /** Initial prompt / vocabulary hint to guide transcription accuracy */
  prompt?: string
  /** Binding name override */
  binding?: string
  /** Event context */
  event?: any
  /** Cloudflare AI Gateway options */
  gateway?: {
    id: string
    skipCache?: boolean
    cacheTtl?: number
  }
}

export interface TranscribeAudioResult {
  /** The transcribed text */
  text: string
  /** Approximate or exact word count */
  wordCount: number
  /** Word-level timestamps and tokens if returned by the model */
  words?: Array<{ word: string; start: number; end: number }>
  /** WebVTT subtitles format if returned */
  vtt?: string
  /** Language detected by the model if available */
  language?: string
  /** Raw output object directly from Cloudflare Workers AI */
  raw: any
}
