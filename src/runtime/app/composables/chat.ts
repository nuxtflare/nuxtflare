import { ref, computed, onMounted, type Ref, type ComputedRef } from "vue"

import type { AgentMessage, AIGatewayOptions } from "../../../types"

export type ChatStatus = "idle" | "submitted" | "streaming" | "error"

export interface ToolCallPayload {
  id: string
  name: string
  arguments: any
}

export interface ToolResultPayload {
  id: string
  name: string
  result: any
}

export interface UseChatOptions {
  /** Target agent name. @default "default" */
  agent?: string

  /** Conversation or session instance ID. @default "default" */
  id?: string

  /** Unique session identifier alias for `id`. @default "default" */
  sessionId?: string

  /** Enable Server-Sent Events token streaming. @default true */
  stream?: boolean

  /** Custom chat API endpoint override. Defaults to `/api/agents/${agent}/chat` */
  api?: string

  /** Initial messages list */
  initialMessages?: AgentMessage[]

  /** Automatically fetch conversation history on mount. @default true */
  loadHistory?: boolean

  /** Cloudflare AI Gateway routing options (caching, logging, analytics) */
  gateway?: AIGatewayOptions

  /** Callback fired for each incremental text token delta */
  onDelta?: (delta: string) => void

  /** Callback fired when a tool execution is initiated */
  onToolCall?: (toolCall: ToolCallPayload) => void

  /** Callback fired when a tool result is received */
  onToolResult?: (toolResult: ToolResultPayload) => void

  /** Callback fired when a full message is completed */
  onFinish?: (message: AgentMessage) => void

  /** Callback fired on streaming error */
  onError?: (error: Error) => void
}

export interface UseChatReturn {
  /** Active message history array. */
  messages: Ref<AgentMessage[]>
  /** Bound user text input value. */
  input: Ref<string>
  /** Detailed lifecycle status of the conversation. */
  status: Ref<ChatStatus>
  /** Whether a message has been submitted or is actively streaming. */
  isLoading: ComputedRef<boolean>
  /** Last streaming or request error encountered. */
  error: Ref<Error | null>
  /** Submits a user message to the agent. */
  send: (content?: string) => Promise<void>
  /** Aborts ongoing streaming response. */
  abort: () => void
  /** Retries the last user turn. */
  retry: () => Promise<void>
  /** Clears conversation messages and resets agent memory. */
  clear: () => Promise<void>
  /** Fetches persisted conversation history from the server. */
  fetchHistory: () => Promise<void>
}

/**
 * Headless AI agent conversation composable with SSE streaming, tool calls, and session
 * persistence.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { messages, input, status, send } = useChat({ agent: 'support' })
 *   </script>
 *   ```
 */
export function useChat(options: UseChatOptions = {}): UseChatReturn {
  const agentName = options.agent || "default"
  const instanceId = options.sessionId || options.id || "default"
  const streamEnabled = options.stream !== false
  const apiEndpoint = options.api || `/api/agents/${agentName}/chat`
  const historyEndpoint = `/api/agents/${agentName}/history?id=${encodeURIComponent(instanceId)}`
  const clearEndpoint = `/api/agents/${agentName}/clear`

  const messages = ref<AgentMessage[]>(options.initialMessages ? [...options.initialMessages] : [])
  const input = ref("")
  const isStreaming = ref(false)
  const status = ref<ChatStatus>("idle")
  const error = ref<Error | null>(null)
  let abortController: AbortController | null = null

  const isLoading = computed(() => status.value === "submitted" || status.value === "streaming")

  const loadConversationHistory = async () => {
    try {
      const res = await fetch(historyEndpoint)
      if (res.ok) {
        const data = (await res.json()) as { messages?: AgentMessage[] }
        if (Array.isArray(data.messages) && data.messages.length > 0) {
          messages.value = data.messages
        }
      }
    } catch {}
  }

  if (options.loadHistory !== false) {
    onMounted(() => {
      void loadConversationHistory()
    })
  }

  /** Abort any ongoing stream or request. */
  const stop = () => {
    if (abortController) {
      abortController.abort()
      abortController = null
    }
    isStreaming.value = false
    if (status.value === "streaming" || status.value === "submitted") {
      status.value = "idle"
    }
  }

  const sendMessage = async (contentOverride?: string) => {
    const text = (contentOverride !== undefined ? contentOverride : input.value).trim()
    if (!text || isStreaming.value) return

    input.value = ""
    error.value = null
    status.value = "submitted"
    abortController = new AbortController()

    const userMsg: AgentMessage = {
      id: `msg_${Date.now()}_u`,
      role: "user",
      content: text,
      createdAt: Date.now(),
    }
    messages.value.push(userMsg)

    // Placeholder assistant message
    const assistantMsg: AgentMessage = {
      id: `msg_${Date.now()}_a`,
      role: "assistant",
      content: "",
      createdAt: Date.now(),
    }
    messages.value.push(assistantMsg)
    isStreaming.value = true
    status.value = "streaming"

    try {
      const res = await fetch(apiEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: instanceId,
          message: text,
          stream: streamEnabled,
          gateway: options.gateway,
        }),
        signal: abortController.signal,
      })

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`)
      }

      if (!res.body) {
        throw new Error("No response body received from agent")
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""

      // Ensure reader can be cancelled on abort signal
      const onAbort = () => {
        reader.cancel().catch(() => {})
      }
      abortController?.signal?.addEventListener("abort", onAbort, { once: true })

      try {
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
                  assistantMsg.content += data.delta
                  options.onDelta?.(data.delta)
                }
              } catch {}
            } else if (eventType === "tool-call" && dataStr) {
              try {
                const data = JSON.parse(dataStr)
                if (!assistantMsg.toolCalls) assistantMsg.toolCalls = []
                assistantMsg.toolCalls.push(data)
                options.onToolCall?.(data)
              } catch {}
            } else if (eventType === "tool-result" && dataStr) {
              try {
                const data = JSON.parse(dataStr)
                options.onToolResult?.(data)
              } catch {}
            } else if (eventType === "done") {
              try {
                const data = JSON.parse(dataStr)
                if (data.content) {
                  assistantMsg.content = data.content
                }
              } catch {}
            } else if (eventType === "error" && dataStr) {
              const data = JSON.parse(dataStr)
              throw new Error(data.message || "Agent streaming failed")
            }
          }
        }
      } finally {
        abortController?.signal?.removeEventListener("abort", onAbort)
      }

      status.value = "idle"
      options.onFinish?.(assistantMsg)
    } catch (err: any) {
      if (err?.name === "AbortError") {
        status.value = "idle"
        return
      }
      error.value = err
      status.value = "error"
      assistantMsg.content =
        assistantMsg.content || `[Error: ${err?.message || "Failed to communicate with agent"}]`
      options.onError?.(err)
    } finally {
      isStreaming.value = false
      abortController = null
    }
  }

  /** Resend the last user message or trigger a regeneration. */
  const reload = async () => {
    if (isStreaming.value) return
    // Find last user message
    const lastUserMsg = [...messages.value].reverse().find((m) => m.role === "user")
    if (!lastUserMsg) return

    // Pop the trailing assistant response if present
    const lastMsg = messages.value[messages.value.length - 1]
    if (lastMsg && lastMsg.role === "assistant") {
      messages.value.pop()
    }

    // Re-send user content
    await sendMessage(lastUserMsg.content)
  }

  const clear = async () => {
    stop()
    messages.value = []
    error.value = null
    status.value = "idle"
    try {
      await fetch(clearEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: instanceId }),
      })
    } catch {}
  }

  return {
    messages,
    input,
    status,
    isLoading,
    error,
    send: sendMessage,
    abort: stop,
    retry: reload,
    clear,
    fetchHistory: loadConversationHistory,
  }
}

/**
 * Universal Vue 3 / Nuxt 5 composable for edge agent conversations with real-time SSE streaming.
 * Alias for `useChat`.
 */
export const useAgentChat = useChat
export type UseAgentChatOptions = UseChatOptions
