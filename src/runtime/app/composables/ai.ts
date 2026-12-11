import { ref, computed, type Ref, type ComputedRef } from "vue"

import { useChat, useAgentChat, type UseChatOptions, type UseAgentChatOptions } from "./chat"

export interface UseAIStreamOptions {
  /** Target API endpoint. Defaults to "/api/ai/stream" */
  api?: string
  /** Model identifier override */
  model?: string
  /** System prompt override */
  system?: string
  /** Model temperature override */
  temperature?: number
  /** Callback fired for each streamed delta chunk */
  onDelta?: (delta: string) => void
  /** Callback fired when streaming finishes */
  onFinish?: (fullText: string) => void
  /** Callback fired on error */
  onError?: (err: Error) => void
}

export interface UseAIStreamReturn {
  /** Actively accumulated streaming completion output. */
  output: Ref<string>
  /** Whether the stream is actively receiving chunk deltas. */
  isStreaming: Ref<boolean>
  /** Last error produced by the stream. */
  error: Ref<Error | null>
  /** Sends a prompt to the AI completion endpoint and streams back the result. */
  send: (prompt: string, overrideOptions?: Partial<UseAIStreamOptions>) => Promise<string>
  /** Aborts the active streaming generation. */
  abort: () => void
  /** Clears output and error state. */
  clear: () => void
}

/**
 * Reactive composable for streaming text completions from Cloudflare Workers AI via SSE.
 *
 * @example
 *   ;```vue
 *   <script setup>
 *   const { output, isStreaming, send, abort, clear } = useAIStream()
 *   </script>
 *   <template>
 *   <button @click="send('Explain quantum physics')">Generate</button>
 *   <div v-if="isStreaming">Streaming...</div>
 *   <p>{{ output }}</p>
 *   </template>
 *   ```
 */
export function useAIStream(options: UseAIStreamOptions = {}): UseAIStreamReturn {
  const text = ref("")
  const isStreaming = ref(false)
  const error = ref<Error | null>(null)
  let abortController: AbortController | null = null

  const send = async (
    prompt: string,
    overrideOptions?: Partial<UseAIStreamOptions>,
  ): Promise<string> => {
    if (!prompt.trim() || isStreaming.value) return ""
    text.value = ""
    error.value = null
    isStreaming.value = true
    abortController = new AbortController()

    const apiEndpoint = overrideOptions?.api || options.api || "/api/ai/stream"
    const model = overrideOptions?.model || options.model
    const system = overrideOptions?.system || options.system
    const temperature = overrideOptions?.temperature ?? options.temperature

    try {
      const res = await fetch(apiEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, model, system, temperature }),
        signal: abortController.signal,
      })

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`)
      }

      if (!res.body) {
        throw new Error("No response body received")
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const events = buffer.split("\n\n")
        buffer = events.pop() || ""

        for (const rawEvent of events) {
          if (!rawEvent.trim()) continue
          const lines = rawEvent.split("\n")
          let eventType = "message"
          let dataStr = ""

          for (const line of lines) {
            if (line.startsWith("event: ")) {
              eventType = line.slice(7).trim()
            } else if (line.startsWith("data: ")) {
              dataStr = line.slice(6).trim()
            }
          }

          if (eventType === "text-delta" && dataStr) {
            try {
              const data = JSON.parse(dataStr)
              if (data.delta) {
                text.value += data.delta
                options.onDelta?.(data.delta)
              }
            } catch {}
          } else if (eventType === "error" && dataStr) {
            const data = JSON.parse(dataStr)
            throw new Error(data.message || "Streaming failed")
          }
        }
      }

      options.onFinish?.(text.value)
      return text.value
    } catch (err: any) {
      if (err.name !== "AbortError") {
        error.value = err
        options.onError?.(err)
      }
      return ""
    } finally {
      isStreaming.value = false
      abortController = null
    }
  }

  const abort = () => {
    if (abortController) {
      abortController.abort()
      abortController = null
      isStreaming.value = false
    }
  }

  const clear = () => {
    abort()
    text.value = ""
    error.value = null
  }

  return {
    output: text,
    isStreaming,
    error,
    send,
    abort,
    clear,
  }
}

export interface UseVectorSearchOptions {
  /** Target API endpoint. Defaults to "/api/ai/search" */
  api?: string
  /** Vector index name */
  index?: string
  /** Number of results to return. Defaults to 5 */
  topK?: number
  /** Specific namespace within the vector index */
  namespace?: string
  /** Metadata filter criteria */
  filter?: Record<string, any>
  /** Minimum similarity score threshold (0.0 to 1.0) */
  minScore?: number
  /** Whether to return the raw vector values in results */
  returnValues?: boolean
  /** Whether to return metadata */
  returnMetadata?: boolean | "all" | "indexed"
  /** Initial search query */
  initialQuery?: string
  /** Auto-run search on mount when initialQuery is provided */
  immediate?: boolean
  /** Debounce delay in milliseconds */
  debounce?: number
  /** Model override for generating query embeddings */
  model?: string
  /** Cloudflare Vectorize binding name override */
  binding?: string
  /** Callback on successful search */
  onSuccess?: (results: any[]) => void
  /** Callback on error */
  onError?: (err: Error) => void
}

export interface UseVectorSearchReturn<T = any> {
  /** Bound search query string. */
  searchQuery: Ref<string>
  /** Similarity search result records. */
  results: Ref<T[]>
  /** Search operation status. */
  status: Ref<"idle" | "searching" | "success" | "error">
  /** Last search error. */
  error: Ref<Error | null>
  /** Result count. */
  count: ComputedRef<number>
  /** Executes search (debounced if configured; pass `immediate: true` in options to bypass). */
  search: (
    queryText?: string,
    overrideOptions?: Partial<UseVectorSearchOptions> & { immediate?: boolean },
  ) => Promise<T[]>
  /** Aborts active search. */
  abort: () => void
  /** Clears search query and results. */
  clear: () => void
  /** Re-executes search with the current query. */
  refresh: () => Promise<T[]>
}

/**
 * Reactive composable for vector similarity search via Cloudflare Vectorize.
 *
 * @example
 *   ;```vue
 *   <script setup>
 *   const { query, results, isSearching, search, clear } = useVectorSearch({ index: "articles", debounce: 300 })
 *   </script>
 *   <template>
 *   <input v-model="query" placeholder="Search semantic articles..." />
 *   <div v-if="isSearching">Searching...</div>
 *   <ul>
 *   <li v-for="res in results" :key="res.id">{{ res.metadata?.title || res.id }}</li>
 *   </ul>
 *   </template>
 *   ```
 */
export function useVectorSearch<T = any>(
  options: UseVectorSearchOptions = {},
): UseVectorSearchReturn<T> {
  const query = ref(options.initialQuery || "")
  const results = ref<T[]>([]) as Ref<T[]>
  const isSearching = ref(false)
  const status = ref<"idle" | "searching" | "success" | "error">("idle")
  const error = ref<Error | null>(null)
  const count = computed(() => results.value.length)
  let abortController: AbortController | null = null
  let debounceTimer: any = null

  const executeSearch = async (
    queryText?: string,
    overrideOptions?: Partial<UseVectorSearchOptions>,
  ): Promise<T[]> => {
    const q = typeof queryText === "string" ? queryText : query.value
    if (typeof queryText === "string") {
      query.value = queryText
    }

    if (!q || !q.trim()) {
      results.value = []
      status.value = "idle"
      return []
    }

    if (abortController) {
      abortController.abort()
    }
    abortController = new AbortController()

    isSearching.value = true
    status.value = "searching"
    error.value = null

    const apiEndpoint = overrideOptions?.api || options.api || "/api/ai/search"
    const index = overrideOptions?.index || options.index || "default"
    const topK = overrideOptions?.topK ?? options.topK ?? 5
    const namespace = overrideOptions?.namespace || options.namespace
    const filter = overrideOptions?.filter || options.filter
    const minScore = overrideOptions?.minScore ?? options.minScore
    const returnValues = overrideOptions?.returnValues ?? options.returnValues
    const returnMetadata = overrideOptions?.returnMetadata ?? options.returnMetadata
    const model = overrideOptions?.model || options.model
    const binding = overrideOptions?.binding || options.binding

    try {
      const res = await fetch(apiEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: q,
          index,
          topK,
          namespace,
          filter,
          minScore,
          returnValues,
          returnMetadata,
          model,
          binding,
        }),
        signal: abortController.signal,
      })

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`)
      }

      const data = await res.json()
      const list = (data.matches || data.results || data) as T[]
      results.value = list
      status.value = "success"
      options.onSuccess?.(list)
      return list
    } catch (err: any) {
      if (err.name !== "AbortError") {
        error.value = err
        status.value = "error"
        options.onError?.(err)
      }
      return []
    } finally {
      isSearching.value = false
      abortController = null
    }
  }

  const debouncedSearch = (
    queryText?: string,
    overrideOptions?: Partial<UseVectorSearchOptions>,
  ): Promise<T[]> => {
    const delay = options.debounce ?? 0
    if (delay <= 0) {
      return executeSearch(queryText, overrideOptions)
    }

    if (typeof queryText === "string") {
      query.value = queryText
    }

    return new Promise((resolve) => {
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(async () => {
        const res = await executeSearch(undefined, overrideOptions)
        resolve(res)
      }, delay)
    })
  }

  const abort = () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    if (abortController) {
      abortController.abort()
      abortController = null
      isSearching.value = false
      if (status.value === "searching") {
        status.value = "idle"
      }
    }
  }

  const clear = () => {
    abort()
    query.value = ""
    results.value = []
    error.value = null
    status.value = "idle"
  }

  const refresh = () => executeSearch(query.value)

  if (options.immediate && options.initialQuery) {
    void executeSearch(options.initialQuery)
  }

  const search = (
    queryText?: string,
    overrideOptions?: Partial<UseVectorSearchOptions> & { immediate?: boolean },
  ): Promise<T[]> => {
    if (overrideOptions?.immediate || !options.debounce) {
      return executeSearch(queryText, overrideOptions)
    }
    return debouncedSearch(queryText, overrideOptions)
  }

  return {
    searchQuery: query,
    results,
    status,
    error,
    count,
    search,
    abort,
    clear,
    refresh,
  }
}

export interface UseEmbeddingsOptions {
  /** Target API endpoint. Defaults to "/api/ai/embed" */
  api?: string
  /** Model override */
  model?: string
  /** Binding override */
  binding?: string
  /** Callback on success */
  onSuccess?: (embeddings: number[][]) => void
  /** Callback on error */
  onError?: (err: Error) => void
}

export interface UseEmbeddingsReturn {
  /** Generated vector embeddings. */
  embeddings: Ref<number[][]>
  /** Whether an embedding request is in flight. */
  isEmbedding: Ref<boolean>
  /** Request status. */
  status: Ref<"idle" | "loading" | "success" | "error">
  /** Last embedding error. */
  error: Ref<Error | null>
  /** Generates embeddings for input string or array of strings. */
  embed: (
    text: string | string[],
    overrideOptions?: Partial<UseEmbeddingsOptions>,
  ) => Promise<number[][]>
  /** Clears stored embeddings. */
  clear: () => void
}

/**
 * Reactive composable for generating text vector embeddings via Cloudflare Workers AI.
 *
 * @example
 *   ;```vue
 *   <script setup>
 *   const { embeddings, isEmbedding, embed } = useEmbeddings()
 *   const generate = async () => {
 *   const vectors = await embed("Semantic search is fast on the edge")
 *   }
 *   </script>
 *   ```
 */
export function useEmbeddings(options: UseEmbeddingsOptions = {}): UseEmbeddingsReturn {
  const embeddings = ref<number[][]>([])
  const isEmbedding = ref(false)
  const status = ref<"idle" | "loading" | "success" | "error">("idle")
  const error = ref<Error | null>(null)

  const embed = async (
    text: string | string[],
    overrideOptions?: Partial<UseEmbeddingsOptions>,
  ): Promise<number[][]> => {
    isEmbedding.value = true
    status.value = "loading"
    error.value = null

    const apiEndpoint = overrideOptions?.api || options.api || "/api/ai/embed"
    const model = overrideOptions?.model || options.model
    const binding = overrideOptions?.binding || options.binding

    try {
      const res = await fetch(apiEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, model, binding }),
      })

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`)
      }

      const data = await res.json()
      const list = (data.data || data.embeddings || data) as number[][]
      embeddings.value = list
      status.value = "success"
      options.onSuccess?.(list)
      return list
    } catch (err: any) {
      error.value = err
      status.value = "error"
      options.onError?.(err)
      return []
    } finally {
      isEmbedding.value = false
    }
  }

  const clear = () => {
    embeddings.value = []
    error.value = null
    status.value = "idle"
  }

  return {
    embeddings,
    isEmbedding,
    status,
    error,
    embed,
    clear,
  }
}

export { useChat, useAgentChat }
export type { UseChatOptions, UseAgentChatOptions }
