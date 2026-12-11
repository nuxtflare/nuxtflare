import "#flare/agents-registry"
import "#flare/tools-registry"
import type { RequestEvent } from "nuxt/server"
import { z } from "zod"

import type {
  AgentDefinition,
  AgentMessage,
  AgentTool,
  StreamTextOptions,
  GenerateObjectOptions,
  GenerateObjectResult,
  DurableObjectStub,
  GenerateImageOptions,
  GenerateImageResult,
  GenerateSpeechOptions,
  GenerateSpeechResult,
  TranscribeAudioInput,
  TranscribeAudioOptions,
  TranscribeAudioResult,
} from "../../../types"

export type { GenerateObjectOptions, GenerateObjectResult } from "../../../types"
import { getAIBinding } from "../../ai"
import { getCloudflareEnv } from "../../bindings"
import { getR2Binding } from "../../blob"
import { getVectorizeBinding } from "../../vectorize"

function getAgentRegistry(): Map<string, AgentDefinition> {
  const g = globalThis as any
  if (!g.__flare_agent_registry__) {
    g.__flare_agent_registry__ = new Map<string, AgentDefinition>()
  }
  return g.__flare_agent_registry__
}

/** Registers an agent definition in the shared server runtime registry. */
export function registerAgentDefinition(definition: AgentDefinition): void {
  if (definition && definition.name) {
    getAgentRegistry().set(definition.name, definition)
  }
}

/** Retrieves a registered agent definition by its unique name. */
export function getAgentDefinition(name: string): AgentDefinition | undefined {
  return getAgentRegistry().get(name)
}

/** Retrieves all currently registered agent definitions. */
export function listAgentDefinitions(): AgentDefinition[] {
  return Array.from(getAgentRegistry().values())
}

// ─── Global Tool Registry ──────────────────────────────────────────────────────

function getToolRegistry(): Map<string, AgentTool> {
  const g = globalThis as any
  if (!g.__flare_tool_registry__) {
    g.__flare_tool_registry__ = new Map<string, AgentTool>()
  }
  return g.__flare_tool_registry__
}

/**
 * Registers a named tool into the shared server-side global tool registry. Called automatically by
 * the generated `#flare/tools-registry` module for every export found in `server/tools/`.
 */
export function registerGlobalTool(name: string, tool: AgentTool): void {
  if (name && tool) {
    getToolRegistry().set(name, { ...tool, name: tool.name ?? name })
  }
}

/**
 * Retrieves a registered global tool by name.
 *
 * @example
 *   const tool = getGlobalTool("searchDocs")
 */
export function getGlobalTool(name: string): AgentTool | undefined {
  return getToolRegistry().get(name)
}

/**
 * Retrieves all tools registered in the global tool registry (from `server/tools/`). Useful for
 * passing all shared tools to an agent definition.
 *
 * @example
 *   export default defineAgent({
 *     name: "support",
 *     tools: listGlobalTools(),
 *   })
 */
export function listGlobalTools(): Record<string, AgentTool> {
  return Object.fromEntries(getToolRegistry())
}

/** @deprecated Use `listGlobalTools()` instead. */
export const getGlobalTools = listGlobalTools

// ──────────────────────────────────────────────────────────────────────────────

/**
 * Define a typed tool for an edge agent or LLM function call.
 *
 * @example
 *   export const searchDocs = defineTool({
 *     description: "Search documentation articles",
 *     parameters: {
 *       type: "object",
 *       properties: { query: { type: "string" } },
 *       required: ["query"],
 *     },
 *     async execute({ query }) {
 *       return await performSearch(query)
 *     },
 *   })
 */
export function defineTool<TParams = any, TResult = any>(
  tool: AgentTool<TParams, TResult>,
): AgentTool<TParams, TResult> {
  return tool
}

/**
 * Define a stateful edge agent and register it in the runtime registry.
 *
 * @example
 *   // server/agents/support.ts
 *   export default defineAgent({
 *     name: "support",
 *     model: "@cf/meta/llama-3.3-70b-instruct",
 *     system: "You are a customer support agent.",
 *     tools: { searchDocs },
 *   })
 */
export function defineAgent(definition: AgentDefinition): AgentDefinition {
  registerAgentDefinition(definition)
  return definition
}

/** Retrieves the Durable Object stub for a specific agent instance. */
export function getAgentDurableObject(
  agentName: string,
  id = "default",
  bindingName = "FLARE_AGENT_DO",
  event?: RequestEvent,
): DurableObjectStub {
  const env = getCloudflareEnv(event)
  const binding = env[bindingName]

  if (!binding || typeof binding.idFromName !== "function") {
    throw new Error(
      `[flare.agents] Durable Object binding "${bindingName}" is not available. Ensure "flare.agents: true" is enabled.`,
    )
  }

  const doId = binding.idFromName(`${agentName}:${id}`)
  return binding.get(doId)
}

/**
 * Server-side client to interact with a stateful edge agent.
 *
 * @example
 *   const agent = useAgent("support", "user_123")
 *   const res = await agent.chat("Where is my package?")
 */

export interface ExtractedToolCall {
  id: string
  name: string
  arguments: Record<string, any>
}

/** Normalizes tool definitions from either an array [tool1, tool2] or a record { tool1, tool2 }. */
export function normalizeTools(
  toolsInput?: Record<string, AgentTool> | AgentTool[],
): Map<string, AgentTool> {
  const map = new Map<string, AgentTool>()
  if (!toolsInput) return map

  if (Array.isArray(toolsInput)) {
    for (const t of toolsInput) {
      if (t && t.name) {
        map.set(t.name, t)
      }
    }
  } else if (typeof toolsInput === "object") {
    for (const [key, t] of Object.entries(toolsInput)) {
      if (t) {
        map.set(t.name || key, { ...t, name: t.name || key })
      }
    }
  }
  return map
}

/**
 * Robustly parses tool calls from Workers AI responses, JSON schemas, or tool payloads. Supports:
 *
 * 1. Workers AI / OpenAI native tool_calls array
 * 2. Llama 3.1/3.3 <tool_call> tags
 * 3. Markdown ```json code blocks
 * 4. Raw JSON strings
 */
export function extractToolCalls(res: any, accumulatedText: string): ExtractedToolCall[] {
  const calls: ExtractedToolCall[] = []

  // 1. Direct tool_calls field on Workers AI response
  const rawCalls = res?.tool_calls || res?.toolCalls
  if (Array.isArray(rawCalls) && rawCalls.length > 0) {
    for (const tc of rawCalls) {
      const name = tc.name || tc.function?.name
      let args = tc.arguments || tc.function?.arguments || {}
      if (typeof args === "string") {
        try {
          args = JSON.parse(args)
        } catch {}
      }
      if (name) {
        calls.push({
          id: tc.id || `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
          name,
          arguments: args,
        })
      }
    }
  }

  // 2. Llama 3.1 & 3.3 <tool_call> tags: <tool_call>{"name": "...", "arguments": {...}}</tool_call>
  if (calls.length === 0 && accumulatedText) {
    const xmlRegex = /<tool_call>([\s\S]*?)<\/tool_call>/gi
    let xmlMatch: RegExpExecArray | null
    while ((xmlMatch = xmlRegex.exec(accumulatedText)) !== null) {
      try {
        const parsed = JSON.parse(xmlMatch[1].trim())
        const name = parsed.name || parsed.function?.name
        const args = parsed.arguments || parsed.parameters || parsed.function?.arguments || {}
        if (name) {
          calls.push({
            id: parsed.id || `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
            name,
            arguments: typeof args === "string" ? JSON.parse(args) : args,
          })
        }
      } catch {}
    }
  }

  // 3. Fallback: Parse markdown JSON block if model outputs tool call syntax in text
  if (calls.length === 0 && accumulatedText) {
    try {
      const match = accumulatedText.match(/```(?:json)?\s*(\{[\s\S]*?"name"[\s\S]*?\})\s*```/i)
      if (match && match[1]) {
        const parsed = JSON.parse(match[1])
        const name = parsed.name || parsed.function?.name
        if (name && (parsed.arguments || parsed.parameters || parsed.function?.arguments)) {
          calls.push({
            id: parsed.id || `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
            name,
            arguments: parsed.arguments || parsed.parameters || parsed.function?.arguments || {},
          })
        }
      }
    } catch {}
  }

  return calls
}

export function serializeToolSchemas(toolsInput?: Record<string, AgentTool> | AgentTool[]) {
  if (!toolsInput) return undefined
  const list: any[] = []
  if (Array.isArray(toolsInput)) {
    for (const t of toolsInput) {
      if (t && t.name) {
        list.push({
          name: t.name,
          description: t.description || "",
          parameters: t.parameters || { type: "object", properties: {} },
        })
      }
    }
  } else if (typeof toolsInput === "object") {
    for (const [key, t] of Object.entries(toolsInput)) {
      if (t) {
        list.push({
          name: t.name || key,
          description: t.description || "",
          parameters: t.parameters || { type: "object", properties: {} },
        })
      }
    }
  }
  return list.length > 0 ? list : undefined
}

export interface AgentChatOptions {
  /** Whether to stream the response back. */
  stream?: boolean
  /** Model override for this conversation turn. */
  model?: string
  /** System prompt override. */
  system?: string
  /** Maximum autonomous tool execution steps. */
  maxSteps?: number
  /** Maximum generation tokens. */
  maxTokens?: number
  /** Sampling temperature. */
  temperature?: number
  /** Cloudflare AI Gateway routing options. */
  gateway?: {
    id: string
    skipCache?: boolean
    cacheTtl?: number
  }
  /** Tool definitions override. */
  tools?: any
  [key: string]: any
}

export interface UseAgentReturn {
  /** Sends a message to the agent and returns the Response (streamed or JSON). */
  chat: (message: string, options?: AgentChatOptions) => Promise<Response>
  /** Fetches complete conversation history from the Durable Object. */
  history: () => Promise<AgentMessage[]>
  /** Clears conversation history and state in the Durable Object. */
  clear: () => Promise<void>
  /** Retrieves custom persisted agent state. */
  getState: () => Promise<Record<string, any>>
  /** Updates custom persisted agent state. */
  setState: (state: Record<string, any>) => Promise<void>
}

/** Resolves Cloudflare AI Gateway routing options from parameters or environment variables. */
export function resolveAiGateway(optsGateway?: {
  id: string
  skipCache?: boolean
  cacheTtl?: number
}): { id: string; skipCache?: boolean; cacheTtl?: number } | undefined {
  if (optsGateway?.id) return optsGateway
  const envGateway =
    (globalThis as any).process?.env?.CLOUDFLARE_AI_GATEWAY ||
    (globalThis as any).process?.env?.AI_GATEWAY
  if (envGateway) {
    return { id: envGateway, skipCache: optsGateway?.skipCache ?? false }
  }
  return undefined
}

/**
 * Safely resolves the namespaced Durable Object instance ID for an agent session. Enforces strict
 * user isolation: authenticated users are locked to their own `usr_<userId>__` namespace,
 * preventing cross-user session enumeration or hijacking.
 */
export function resolveAgentInstanceId(userId?: string | null, rawId?: unknown): string {
  const rawSuffix = rawId
    ? String(rawId)
        .replace(/[^a-zA-Z0-9_-]/g, "")
        .slice(0, 64)
    : "default"
  return userId ? `usr_${userId}__${rawSuffix || "default"}` : `anon_${rawSuffix || "default"}`
}

/**
 * Accesses an Edge AI Agent backed by Cloudflare Durable Objects.
 *
 * @example
 *   ;```ts
 *   const agent = useAgent("support", "user_123")
 *   const res = await agent.chat("How do I reset my password?")
 *   ```
 */
export function useAgent(agentName: string, id = "default", event?: RequestEvent): UseAgentReturn {
  const stub = getAgentDurableObject(agentName, id, "FLARE_AGENT_DO", event)
  const def = getAgentDefinition(agentName)

  return {
    async chat(
      message: string,
      options?: {
        stream?: boolean
        model?: string
        system?: string
        maxSteps?: number
        maxTokens?: number
        temperature?: number
        gateway?: {
          id: string
          skipCache?: boolean
          cacheTtl?: number
        }
      },
    ) {
      const toolSchemas = serializeToolSchemas((options as any)?.tools || def?.tools)
      const response = await stub.fetch(
        new Request("http://agent/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            agentName,
            message,
            system: options?.system || def?.system,
            model: options?.model || def?.model,
            maxSteps: options?.maxSteps ?? def?.maxSteps,
            maxTokens: options?.maxTokens ?? def?.maxTokens,
            temperature: options?.temperature ?? def?.temperature,
            gateway: options?.gateway || def?.gateway,
            tools: toolSchemas,
            ...options,
          }),
        }),
      )
      return response
    },

    async history(): Promise<AgentMessage[]> {
      const response = await stub.fetch(new Request("http://agent/history"))
      const data = (await response.json()) as { messages: AgentMessage[] }
      return data.messages || []
    },

    async clear(): Promise<void> {
      await stub.fetch(new Request("http://agent/clear", { method: "POST" }))
    },

    async getState(): Promise<Record<string, any>> {
      const response = await stub.fetch(new Request("http://agent/state"))
      const data = (await response.json()) as { state: Record<string, any> }
      return data.state || {}
    },

    async setState(state: Record<string, any>): Promise<void> {
      await stub.fetch(
        new Request("http://agent/state", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(state),
        }),
      )
    },
  }
}

/**
 * Generate vector embeddings for text using Cloudflare Workers AI.
 *
 * @default model: "@cf/baai/bge-base-en-v1.5"
 */
export async function embedText(
  text: string | string[],
  options?: { model?: string; binding?: string; event?: RequestEvent },
): Promise<number[][]> {
  const model = options?.model || "@cf/baai/bge-base-en-v1.5"
  const texts = Array.isArray(text) ? text : [text]

  try {
    const ai = getAIBinding(options?.binding, options?.event)
    const result: any = await ai.run(model, { text: texts })
    if (Array.isArray(result?.data)) {
      return result.data
    }
    if (Array.isArray(result)) {
      return result
    }
    return []
  } catch (err: any) {
    if (err?.message?.includes("was not found")) {
      // Deterministic dev-mock embedding vector (768 dimensions)
      return texts.map((txt) => {
        const vec = Array.from({ length: 768 }, () => 0)
        for (let i = 0; i < txt.length; i++) {
          vec[i % 768] = (vec[i % 768] + txt.charCodeAt(i)) / 1000
        }
        return vec
      })
    }
    throw err
  }
}

export interface SimilaritySearchOptions {
  topK?: number
  binding?: string
  namespace?: string
  filter?: Record<string, any>
  returnValues?: boolean
  returnMetadata?: boolean | "all" | "indexed"
  model?: string
  event?: RequestEvent
}

/** Performs vector similarity search using Cloudflare Vectorize. */
export async function similaritySearch(
  indexName: string,
  query: string,
  options?: SimilaritySearchOptions,
): Promise<any[]> {
  const embeddings = await embedText(query, options)
  const vector = embeddings[0]
  if (!vector) return []

  let vectorize: any
  try {
    vectorize = getVectorizeBinding(options?.binding, options?.event)
  } catch (err: any) {
    if (err?.message?.includes("was not found")) {
      // Dev mock fallback search result
      return [
        {
          id: `mock-${indexName}-1`,
          score: 0.95,
          metadata: { text: `Dev mock match for "${query}" in index "${indexName}"` },
        },
      ]
    }
    throw err
  }

  const queryOpts: any = {
    topK: options?.topK || 5,
    returnMetadata: options?.returnMetadata ?? true,
  }
  if (options?.namespace) queryOpts.namespace = options.namespace
  if (options?.filter) queryOpts.filter = options.filter
  if (options?.returnValues !== undefined) queryOpts.returnValues = options.returnValues

  const results = await vectorize.query(vector, queryOpts)
  return results.matches || []
}

/** Detects whether an input schema is a Zod schema. */
export function isZodSchema(schema: any): boolean {
  return Boolean(schema && typeof schema === "object" && typeof schema.safeParse === "function")
}

/**
 * Converts a Zod schema or plain JSON schema into a valid JSON Schema object suitable for
 * Cloudflare Workers AI constrained decoding (response_format).
 */
export function schemaToJsonSchema(schema: any): Record<string, any> {
  if (!schema) {
    return { type: "object", properties: {} }
  }

  // 1. Zod Schema
  if (isZodSchema(schema)) {
    try {
      if (typeof (z as any).toJSONSchema === "function") {
        const converted = (z as any).toJSONSchema(schema)
        if (converted && typeof converted === "object") {
          const { $schema, ...clean } = converted
          return clean
        }
      }
    } catch {}

    if (schema.shape && typeof schema.shape === "object") {
      const properties: Record<string, any> = {}
      const required: string[] = []
      for (const [key] of Object.entries(schema.shape)) {
        properties[key] = { type: "string" }
        required.push(key)
      }
      return { type: "object", properties, required }
    }
  }

  // 2. Plain JSON Schema object
  if (typeof schema === "object") {
    const { $schema, ...clean } = schema
    return clean
  }

  return { type: "object", properties: {} }
}

/**
 * Robustly extracts and parses a JSON object or array from a model response string. Strips markdown
 * code fences (`json ... `) and handles leading/trailing prose.
 */
export function extractJsonObject(input: any): any {
  if (input !== null && typeof input === "object") {
    return input
  }
  if (typeof input !== "string") {
    throw new Error(`[flare:ai] Cannot parse JSON from non-string value: ${typeof input}`)
  }

  const trimmed = input.trim()

  // 1. Direct JSON parse
  try {
    return JSON.parse(trimmed)
  } catch {}

  // 2. Strip markdown code fence: ```json ... ``` or ``` ... ```
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim())
    } catch {}
  }

  // 3. Find outer braces {...} or brackets [...]
  const firstBrace = trimmed.indexOf("{")
  const firstBracket = trimmed.indexOf("[")
  let startIdx = -1
  let endIdx = -1

  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    startIdx = firstBrace
    endIdx = trimmed.lastIndexOf("}")
  } else if (firstBracket !== -1) {
    startIdx = firstBracket
    endIdx = trimmed.lastIndexOf("]")
  }

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const candidate = trimmed.slice(startIdx, endIdx + 1)
    try {
      return JSON.parse(candidate)
    } catch {}
  }

  throw new Error(
    `[flare:ai] Failed to extract valid JSON from model response: "${trimmed.slice(0, 100)}..."`,
  )
}

/**
 * Synthesizes a valid default mock object conforming to a JSON Schema. Used during local
 * development and testing when no Cloudflare AI token is present.
 */
export function synthesizeMockFromSchema(jsonSchema: Record<string, any>): any {
  if (!jsonSchema || typeof jsonSchema !== "object") return {}

  if (jsonSchema.type === "object" || jsonSchema.properties) {
    const result: Record<string, any> = {}
    const props = jsonSchema.properties || {}
    for (const [key, propDef] of Object.entries<any>(props)) {
      if (propDef.enum && Array.isArray(propDef.enum) && propDef.enum.length > 0) {
        result[key] = propDef.default ?? propDef.enum[0]
      } else if (propDef.type === "string") {
        result[key] = propDef.default ?? `mock_${key}`
      } else if (propDef.type === "number" || propDef.type === "integer") {
        result[key] = propDef.default ?? 42
      } else if (propDef.type === "boolean") {
        result[key] = propDef.default ?? true
      } else if (propDef.type === "array") {
        if (
          propDef.items?.enum &&
          Array.isArray(propDef.items.enum) &&
          propDef.items.enum.length > 0
        ) {
          result[key] = propDef.default ?? [propDef.items.enum[0]]
        } else {
          result[key] =
            propDef.default ?? (propDef.items?.type === "string" ? ["item_1", "item_2"] : [])
        }
      } else if (propDef.type === "object" || propDef.properties) {
        result[key] = synthesizeMockFromSchema(propDef)
      } else {
        result[key] = propDef.default ?? `mock_${key}`
      }
    }
    return result
  }

  if (jsonSchema.type === "array") {
    return []
  }

  return {}
}

/**
 * Generate a complete text response using Cloudflare Workers AI with optional autonomous tool
 * calling.
 */
export async function generateText(options: StreamTextOptions): Promise<string> {
  const model = options.model || "@cf/meta/llama-3.3-70b-instruct"
  const ai = getAIBinding(options.binding, options.event)

  const messages: any[] = []
  if (options.system) {
    messages.push({ role: "system", content: options.system })
  }
  if (options.messages) {
    messages.push(...options.messages.map((m) => ({ role: m.role, content: m.content })))
  } else if (options.prompt) {
    messages.push({ role: "user", content: options.prompt })
  }

  const aiOptions: any = {
    messages,
    temperature: options.temperature,
    max_tokens: options.maxTokens,
  }
  const gateway = resolveAiGateway(options.gateway)
  if (gateway) {
    aiOptions.gateway = gateway
  }

  // 1. Direct text generation if no tools are provided
  if (!options.tools) {
    const result: any = await ai.run(model, aiOptions)
    return result?.response || String(result || "")
  }

  // 2. Autonomous tool calling loop if tools are provided
  const toolsMap = normalizeTools(options.tools)
  const serializedTools = serializeToolSchemas(options.tools)
  if (serializedTools && serializedTools.length > 0) {
    aiOptions.tools = serializedTools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description || "",
        parameters: t.parameters || { type: "object", properties: {} },
      },
    }))
  }

  const maxSteps = options.maxSteps ?? 5
  let step = 0
  let finalResponse = ""

  while (step < maxSteps) {
    step++
    const result: any = await ai.run(model, aiOptions)
    const rawResponse = result?.response || ""
    const toolCalls = extractToolCalls(result, typeof rawResponse === "string" ? rawResponse : "")

    if (toolCalls.length === 0) {
      finalResponse = typeof rawResponse === "string" ? rawResponse : JSON.stringify(rawResponse)
      break
    }

    // Append assistant's turn with tool calls to conversation history
    messages.push({
      role: "assistant",
      content: rawResponse || "",
      tool_calls: toolCalls.map((tc) => ({
        id: tc.id,
        type: "function",
        function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
      })),
    })

    // Execute each called tool
    for (const call of toolCalls) {
      const tool = toolsMap.get(call.name)
      let toolResult: any
      if (tool && typeof tool.execute === "function") {
        try {
          toolResult = await tool.execute(call.arguments, {
            toolCallId: call.id,
            event: options.event,
          })
        } catch (toolErr: any) {
          toolResult = { error: toolErr?.message || String(toolErr) }
        }
      } else {
        toolResult = { error: `Tool "${call.name}" not found` }
      }

      messages.push({
        role: "tool",
        name: call.name,
        tool_call_id: call.id,
        content: typeof toolResult === "string" ? toolResult : JSON.stringify(toolResult),
      })
    }
  }

  return finalResponse
}

/**
 * Generates a structured, strongly-typed JSON object using Cloudflare Workers AI constrained
 * decoding (JSON schema) and schema validation.
 *
 * Supports Zod schemas (`z.object({...})`) or plain JSON schemas.
 *
 * @example
 *   ;```ts
 *   import { z } from "zod"
 *   import { ai } from "nuxtflare/server"
 *
 *   const profile = await ai.generateObject({
 *     prompt: "Extract user info: Alice Smith, 29 years old, loves hiking and photography",
 *     schema: z.object({
 *       name: z.string(),
 *       age: z.number(),
 *       interests: z.array(z.string()),
 *     }),
 *   })
 *   console.log(profile.object.name) // "Alice Smith"
 *   ```
 */
export async function generateObject<T = any>(
  options: GenerateObjectOptions<T>,
): Promise<GenerateObjectResult<T>> {
  if (!options || !options.schema) {
    throw new Error("[flare:ai:generateObject] 'schema' option is required.")
  }

  const model = options.model || "@cf/meta/llama-3.3-70b-instruct"
  const jsonSchema = schemaToJsonSchema(options.schema)
  const schemaName = options.schemaName || "output"

  const systemInstructions = [
    options.system || "You are a precise data extraction and JSON generation engine.",
    `Return ONLY a valid JSON object matching the JSON schema below. Do not wrap in markdown fences or include explanations.`,
    `Schema: ${schemaName}`,
    options.schemaDescription ? `Description: ${options.schemaDescription}` : "",
    `JSON Schema: ${JSON.stringify(jsonSchema)}`,
  ]
    .filter(Boolean)
    .join("\n\n")

  const messages: any[] = [{ role: "system", content: systemInstructions }]

  if (options.messages && Array.isArray(options.messages)) {
    messages.push(...options.messages.map((m) => ({ role: m.role, content: m.content })))
  } else if (options.prompt) {
    messages.push({ role: "user", content: options.prompt })
  }

  const aiOptions: any = {
    messages,
    temperature: options.temperature ?? 0.1,
    max_tokens: options.maxTokens,
  }

  const gateway = resolveAiGateway(options.gateway)
  if (gateway) {
    aiOptions.gateway = gateway
  }

  // Constrained decoding / response_format
  const mode = options.mode || "auto"
  if (mode === "json_schema" || mode === "auto") {
    aiOptions.response_format = {
      type: "json_schema",
      json_schema: {
        name: schemaName,
        strict: true,
        schema: jsonSchema,
      },
    }
  } else if (mode === "json_object") {
    aiOptions.response_format = { type: "json_object" }
  } else if (mode === "tool_call") {
    aiOptions.tools = [
      {
        type: "function",
        function: {
          name: schemaName,
          description: options.schemaDescription || "Structured output extractor",
          parameters: jsonSchema,
        },
      },
    ]
  }

  let rawResult: any

  try {
    const ai = getAIBinding(options.binding, options.event)
    rawResult = await ai.run(model, aiOptions)
  } catch (err: any) {
    if (err?.message?.includes("was not found")) {
      // Dev mock fallback when running locally or in tests without Cloudflare AI binding
      const mockObj = synthesizeMockFromSchema(jsonSchema)
      const validatedMock = isZodSchema(options.schema)
        ? (options.schema.safeParse(mockObj).data ?? mockObj)
        : mockObj
      return {
        object: validatedMock as T,
        text: JSON.stringify(validatedMock),
        usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
        finishReason: "stop",
      }
    }
    throw err
  }

  // Handle tool_call extraction mode
  if (mode === "tool_call") {
    const calls = extractToolCalls(rawResult, rawResult?.response || "")
    if (calls.length > 0 && calls[0]?.arguments) {
      const parsedObj = calls[0].arguments
      if (isZodSchema(options.schema)) {
        const val = options.schema.safeParse(parsedObj)
        if (!val.success) {
          throw new Error(
            `[flare:ai:generateObject] Schema validation failed: ${val.error.message}`,
          )
        }
        return {
          object: val.data as T,
          text: JSON.stringify(val.data),
          finishReason: "stop",
        }
      }
      return {
        object: parsedObj as T,
        text: JSON.stringify(parsedObj),
        finishReason: "stop",
      }
    }
  }

  // Extract raw text response
  const rawText =
    typeof rawResult?.response === "string"
      ? rawResult.response
      : typeof rawResult === "string"
        ? rawResult
        : JSON.stringify(rawResult?.response || rawResult || {})

  // Parse JSON
  const parsed = extractJsonObject(rawText)

  // Validate against Zod schema if provided
  let finalObject: T
  if (isZodSchema(options.schema)) {
    const parseResult = options.schema.safeParse(parsed)
    if (!parseResult.success) {
      throw new Error(
        `[flare:ai:generateObject] Schema validation failed: ${parseResult.error.message}`,
      )
    }
    finalObject = parseResult.data as T
  } else {
    finalObject = parsed as T
  }

  return {
    object: finalObject,
    text: rawText,
    usage: rawResult?.usage
      ? {
          promptTokens: rawResult.usage.prompt_tokens ?? rawResult.usage.promptTokens,
          completionTokens: rawResult.usage.completion_tokens ?? rawResult.usage.completionTokens,
          totalTokens: rawResult.usage.total_tokens ?? rawResult.usage.totalTokens,
        }
      : undefined,
    finishReason: rawResult?.finish_reason || "stop",
  }
}

/** Stream text directly via Server-Sent Events using Cloudflare Workers AI. */
export async function streamText(options: StreamTextOptions): Promise<Response> {
  const model = options.model || "@cf/meta/llama-3.3-70b-instruct"
  const ai = getAIBinding(options.binding, options.event)

  const messages: any[] = []
  if (options.system) {
    messages.push({ role: "system", content: options.system })
  }
  if (options.messages) {
    messages.push(...options.messages.map((m) => ({ role: m.role, content: m.content })))
  } else if (options.prompt) {
    messages.push({ role: "user", content: options.prompt })
  }

  const { readable, writable } = new TransformStream()
  const writer = writable.getWriter()
  const encoder = new TextEncoder()

  void (async () => {
    try {
      const runOptions: any = {
        messages,
        temperature: options.temperature,
        stream: true,
      }
      const streamGateway = resolveAiGateway(options.gateway)
      if (streamGateway) {
        runOptions.gateway = streamGateway
      }

      const aiStream: any = await ai.run(model, runOptions)

      if (aiStream && typeof aiStream.getReader === "function") {
        const reader = aiStream.getReader()
        const decoder = new TextDecoder()
        let sseBuffer = ""

        while (true) {
          const { done, value } = await reader.read()
          if (done) {
            if (sseBuffer.trim().startsWith("data: ")) {
              const dataStr = sseBuffer.trim().slice(6).trim()
              if (dataStr !== "[DONE]") {
                try {
                  const parsed = JSON.parse(dataStr)
                  const delta = parsed.response || parsed.delta?.content || ""
                  if (delta) {
                    await writer.write(
                      encoder.encode(`event: text-delta\ndata: ${JSON.stringify({ delta })}\n\n`),
                    )
                  }
                } catch {}
              }
            }
            break
          }
          sseBuffer += decoder.decode(value, { stream: true })
          const lines = sseBuffer.split("\n")
          sseBuffer = lines.pop() || ""

          for (const line of lines) {
            if (line.startsWith("data: ")) {
              const dataStr = line.slice(6).trim()
              if (dataStr === "[DONE]") continue
              try {
                const parsed = JSON.parse(dataStr)
                const delta = parsed.response || parsed.delta?.content || ""
                if (delta) {
                  await writer.write(
                    encoder.encode(`event: text-delta\ndata: ${JSON.stringify({ delta })}\n\n`),
                  )
                }
              } catch {}
            }
          }
        }
      } else if (aiStream?.response) {
        await writer.write(
          encoder.encode(
            `event: text-delta\ndata: ${JSON.stringify({ delta: aiStream.response })}\n\n`,
          ),
        )
      }

      await writer.write(encoder.encode(`event: done\ndata: {}\n\n`))
    } catch (err: any) {
      await writer.write(
        encoder.encode(
          `event: error\ndata: ${JSON.stringify({ message: err?.message || "Stream error" })}\n\n`,
        ),
      )
    } finally {
      await writer.close()
    }
  })()

  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  })
}

// ══════════════════════════════════════════════════════════════════════════════
// Multimodal AI Utilities: Image Generation, Speech Synthesis, Transcription
// ══════════════════════════════════════════════════════════════════════════════

/** Converts various stream, buffer, ArrayBuffer, Blob or array representations into a Uint8Array */
async function toUint8Array(input: any): Promise<Uint8Array> {
  if (!input) return new Uint8Array(0)
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  }
  if (Array.isArray(input)) return new Uint8Array(input)
  if (typeof Blob !== "undefined" && input instanceof Blob) {
    const ab = await input.arrayBuffer()
    return new Uint8Array(ab)
  }
  if (typeof Response !== "undefined" && input instanceof Response) {
    const ab = await input.arrayBuffer()
    return new Uint8Array(ab)
  }
  if (input && typeof input.getReader === "function") {
    const reader = input.getReader()
    const chunks: Uint8Array[] = []
    let totalLength = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value)
        chunks.push(chunk)
        totalLength += chunk.byteLength
      }
    }
    const combined = new Uint8Array(totalLength)
    let offset = 0
    for (const chunk of chunks) {
      combined.set(chunk, offset)
      offset += chunk.byteLength
    }
    return combined
  }
  if (typeof input === "string") {
    const base64Match = input.match(/^data:.*?;base64,(.*)$/)
    const rawStr = base64Match ? base64Match[1] : input
    try {
      const binary = atob(rawStr)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
      }
      return bytes
    } catch {
      return new TextEncoder().encode(input)
    }
  }
  return new Uint8Array(0)
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = ""
  const len = bytes.byteLength
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

/** Valid minimal 67-byte PNG image bytes for dev-mock fallback */
function createDevMockImageBytes(_prompt: string, _format = "png"): Uint8Array {
  return new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
    0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10,
    45, 180, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
  ])
}

/** Valid minimal 44-byte WAV header for dev-mock fallback */
function createDevMockWavBytes(_text: string): Uint8Array {
  return new Uint8Array([
    82, 73, 70, 70, 36, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0, 0, 0, 1, 0, 1, 0, 64, 31,
    0, 0, 128, 62, 0, 0, 2, 0, 16, 0, 100, 97, 116, 97, 0, 0, 0, 0,
  ])
}

/**
 * Generate an image using Cloudflare Workers AI.
 *
 * @example
 *   const img = await generateImage("A futuristic city at sunset, synthwave style")
 *   return img.toResponse()
 *
 * @default model "@cf/black-forest-labs/flux-1-schnell"
 * @param options Text prompt string or configuration options
 */
export async function generateImage(
  options: string | GenerateImageOptions,
): Promise<GenerateImageResult> {
  const opts: GenerateImageOptions = typeof options === "string" ? { prompt: options } : options
  const prompt = opts.prompt
  const model = opts.model || "@cf/black-forest-labs/flux-1-schnell"

  let uint8Array: Uint8Array
  const mimeType =
    opts.format === "jpeg" ? "image/jpeg" : opts.format === "webp" ? "image/webp" : "image/png"

  try {
    const ai = getAIBinding(opts.binding, opts.event)
    const inputs: Record<string, any> = { prompt }

    if (opts.negativePrompt) inputs.negative_prompt = opts.negativePrompt
    if (opts.steps !== undefined) inputs.num_steps = opts.steps
    if (opts.width !== undefined) inputs.width = opts.width
    if (opts.height !== undefined) inputs.height = opts.height
    if (opts.guidance !== undefined) inputs.guidance = opts.guidance
    if (opts.seed !== undefined) inputs.seed = opts.seed
    if (opts.strength !== undefined) inputs.strength = opts.strength

    if (opts.image) {
      const imgBytes = await toUint8Array(opts.image)
      inputs.image = Array.from(imgBytes)
    }

    const gateway = resolveAiGateway(opts.gateway)
    const aiOptions = gateway ? { gateway } : undefined
    const rawResult: any = await ai.run(model, inputs, aiOptions)

    if (rawResult?.image && typeof rawResult.image === "string") {
      uint8Array = await toUint8Array(rawResult.image)
    } else {
      uint8Array = await toUint8Array(rawResult)
    }
  } catch (err: any) {
    if (err?.message?.includes("was not found")) {
      uint8Array = createDevMockImageBytes(prompt, opts.format)
    } else {
      throw err
    }
  }

  const base64 = uint8ArrayToBase64(uint8Array)
  const dataUrl = `data:${mimeType};base64,${base64}`

  return {
    uint8Array,
    arrayBuffer: uint8Array.buffer.slice(
      uint8Array.byteOffset,
      uint8Array.byteOffset + uint8Array.byteLength,
    ) as ArrayBuffer,
    base64,
    dataUrl,
    mimeType,
    width: opts.width,
    height: opts.height,
    toResponse(headers?: HeadersInit) {
      return new Response(uint8Array as any, {
        headers: {
          "Content-Type": mimeType,
          "Content-Length": String(uint8Array.byteLength),
          "Cache-Control": "public, max-age=31536000, immutable",
          ...(headers as Record<string, string>),
        },
      })
    },
    async saveToBlob(
      key: string,
      saveOpts?: { binding?: string; event?: RequestEvent; contentType?: string },
    ) {
      const r2 = getR2Binding(saveOpts?.binding, saveOpts?.event || opts.event)
      return await r2.put(key, uint8Array, {
        httpMetadata: {
          contentType: saveOpts?.contentType || mimeType,
        },
      })
    },
  }
}

/** Alias for `generateImage`. */
export const textToImage = generateImage

/**
 * Generate spoken audio from text using Cloudflare Workers AI Text-to-Speech (TTS).
 *
 * @example
 *   const audio = await generateSpeech("Welcome to our platform!")
 *   return audio.toResponse()
 *
 * @default model "@cf/meta/mms-tts-eng"
 * @param options Text script or configuration options
 */
export async function generateSpeech(
  options: string | GenerateSpeechOptions,
): Promise<GenerateSpeechResult> {
  const opts: GenerateSpeechOptions = typeof options === "string" ? { text: options } : options
  const text = opts.text
  const model = opts.model || "@cf/meta/mms-tts-eng"
  const mimeType = "audio/wav"

  let uint8Array: Uint8Array

  try {
    const ai = getAIBinding(opts.binding, opts.event)
    const inputs: Record<string, any> = { text }
    if (opts.lang) inputs.lang = opts.lang

    const gateway = resolveAiGateway(opts.gateway)
    const aiOptions = gateway ? { gateway } : undefined
    const rawResult: any = await ai.run(model, inputs, aiOptions)
    uint8Array = await toUint8Array(rawResult)
  } catch (err: any) {
    if (err?.message?.includes("was not found")) {
      uint8Array = createDevMockWavBytes(text)
    } else {
      throw err
    }
  }

  const base64 = uint8ArrayToBase64(uint8Array)
  const dataUrl = `data:${mimeType};base64,${base64}`

  return {
    uint8Array,
    arrayBuffer: uint8Array.buffer.slice(
      uint8Array.byteOffset,
      uint8Array.byteOffset + uint8Array.byteLength,
    ) as ArrayBuffer,
    base64,
    dataUrl,
    mimeType,
    toResponse(headers?: HeadersInit) {
      return new Response(uint8Array as any, {
        headers: {
          "Content-Type": mimeType,
          "Content-Length": String(uint8Array.byteLength),
          "Cache-Control": "no-cache",
          ...(headers as Record<string, string>),
        },
      })
    },
    async saveToBlob(
      key: string,
      saveOpts?: { binding?: string; event?: RequestEvent; contentType?: string },
    ) {
      const r2 = getR2Binding(saveOpts?.binding, saveOpts?.event || opts.event)
      return await r2.put(key, uint8Array, {
        httpMetadata: {
          contentType: saveOpts?.contentType || mimeType,
        },
      })
    },
  }
}

/** Alias for `generateSpeech`. */
export const textToSpeech = generateSpeech

/**
 * Transcribe spoken audio to text using Cloudflare Workers AI Whisper (STT).
 *
 * @example
 *   const result = await transcribeAudio(audioBytes)
 *   console.log(result.text)
 *
 * @default model "@cf/openai/whisper"
 * @param options Audio data (Uint8Array, ArrayBuffer, Blob, number array) or configuration options
 */
export async function transcribeAudio(
  options: TranscribeAudioInput | TranscribeAudioOptions,
): Promise<TranscribeAudioResult> {
  const opts: TranscribeAudioOptions =
    typeof options === "object" &&
    options !== null &&
    "audio" in options &&
    !ArrayBuffer.isView(options) &&
    !(options instanceof ArrayBuffer) &&
    !(typeof Blob !== "undefined" && options instanceof Blob)
      ? (options as TranscribeAudioOptions)
      : { audio: options as TranscribeAudioInput }

  const model = opts.model || "@cf/openai/whisper"
  const audioBytes = await toUint8Array(opts.audio)

  try {
    const ai = getAIBinding(opts.binding, opts.event)
    const inputs: Record<string, any> = {
      audio: Array.from(audioBytes),
    }
    if (opts.language) inputs.language = opts.language
    if (opts.task) inputs.task = opts.task

    const gateway = resolveAiGateway(opts.gateway)
    const aiOptions = gateway ? { gateway } : undefined
    const rawResult: any = await ai.run(model, inputs, aiOptions)

    const text = rawResult?.text || ""
    const wordCount = rawResult?.word_count || (text ? text.trim().split(/\s+/).length : 0)

    return {
      text,
      wordCount,
      words: rawResult?.words,
      vtt: rawResult?.vtt,
      language: opts.language,
      raw: rawResult,
    }
  } catch (err: any) {
    if (err?.message?.includes("was not found")) {
      const wordCount = 5
      const text = `[Dev Mock] Transcribed audio (${audioBytes.byteLength} bytes)`
      return {
        text,
        wordCount,
        raw: { text, word_count: wordCount },
      }
    }
    throw err
  }
}

/** Alias for `transcribeAudio`. */
export const speechToText = transcribeAudio
