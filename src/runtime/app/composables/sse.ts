import { ref, onBeforeUnmount, type Ref, unref, watch } from "vue"

export interface UseEventStreamOptions {
  /**
   * Connect immediately when composable is invoked.
   *
   * @default true
   */
  immediate?: boolean

  /**
   * Auto reconnect when connection drops.
   *
   * @default true
   */
  autoReconnect?: boolean | { retries?: number; delay?: number }

  /** Optional custom event names to listen for in addition to standard "message". */
  events?: string[]

  /**
   * Pass credentials (cookies) with the EventSource request.
   *
   * @default false
   */
  withCredentials?: boolean
}

export interface UseEventStreamReturn<T = any> {
  /**
   * The latest message payload received from the stream. Automatically parsed as JSON if valid,
   * otherwise raw string.
   */
  data: Ref<T | null>

  /** Current connection status. */
  status: Ref<"CONNECTING" | "OPEN" | "CLOSED">

  /** Error object if connection failed. */
  error: Ref<Error | null>

  /** Last event type received (e.g. "message", "update", "ping"). */
  lastEvent: Ref<string | null>

  /** Last message ID received. */
  lastId: Ref<string | null>

  /** Manually open or reconnect the event stream. */
  open: () => void

  /** Close the event stream connection. */
  close: () => void

  /** Register a listener for a specific named SSE event. */
  on: (eventName: string, handler: (payload: any) => void) => () => void
}

/**
 * Universal Vue composable for subscribing to Server-Sent Events (SSE) live streams.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { data, status, close } = useEventStream("/api/live/metrics")
 *   </script>
 *
 *   <template>
 *   <div>Status: {{ status }}</div>
 *   <div v-if="data">Live Metric: {{ data.cpu }}%</div>
 *   </template>
 *   ```
 */
export function useEventStream<T = any>(
  url: string | Ref<string> | (() => string),
  options: UseEventStreamOptions = {},
): UseEventStreamReturn<T> {
  const data = ref<T | null>(null) as Ref<T | null>
  const status = ref<"CONNECTING" | "OPEN" | "CLOSED">("CLOSED")
  const error = ref<Error | null>(null)
  const lastEvent = ref<string | null>(null)
  const lastId = ref<string | null>(null)

  const customListeners = new Map<string, Set<(payload: any) => void>>()

  let eventSource: EventSource | null = null
  let retryCount = 0
  let retryTimer: any = null

  const getUrl = () => {
    if (typeof url === "function") return url()
    return unref(url)
  }

  function parseData(raw: string): any {
    try {
      return JSON.parse(raw)
    } catch {
      return raw
    }
  }

  function dispatchToListeners(eventName: string, payload: any) {
    const handlers = customListeners.get(eventName)
    if (handlers) {
      for (const h of handlers) {
        try {
          h(payload)
        } catch (e) {
          console.error(`[flare:useEventStream] Error in listener for "${eventName}":`, e)
        }
      }
    }
  }

  function close() {
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
    if (eventSource) {
      eventSource.close()
      eventSource = null
    }
    status.value = "CLOSED"
  }

  function open() {
    if (import.meta.server) return
    close()

    const targetUrl = getUrl()
    if (!targetUrl) return

    status.value = "CONNECTING"
    error.value = null

    try {
      eventSource = new EventSource(targetUrl, {
        withCredentials: options.withCredentials ?? false,
      })

      eventSource.onopen = () => {
        status.value = "OPEN"
        error.value = null
        retryCount = 0
      }

      eventSource.onmessage = (e: MessageEvent) => {
        lastEvent.value = "message"
        if (e.lastEventId) lastId.value = e.lastEventId
        const parsed = parseData(e.data)
        data.value = parsed
        dispatchToListeners("message", parsed)
      }

      eventSource.onerror = (e) => {
        status.value = "CONNECTING"
        error.value = new Error("EventSource connection error")

        const autoReconnect = options.autoReconnect ?? true
        if (autoReconnect) {
          const maxRetries = typeof autoReconnect === "object" ? (autoReconnect.retries ?? 5) : 5
          const delay = typeof autoReconnect === "object" ? (autoReconnect.delay ?? 2000) : 2000

          if (retryCount < maxRetries) {
            retryCount++
            if (retryTimer) clearTimeout(retryTimer)
            retryTimer = setTimeout(() => {
              if (status.value !== "CLOSED") {
                open()
              }
            }, delay)
          } else {
            close()
          }
        }
      }

      // Attach configured custom events
      if (options.events?.length) {
        for (const evtName of options.events) {
          eventSource.addEventListener(evtName, (e: any) => {
            lastEvent.value = evtName
            if (e.lastEventId) lastId.value = e.lastEventId
            const parsed = parseData(e.data)
            data.value = parsed
            dispatchToListeners(evtName, parsed)
          })
        }
      }
    } catch (err: any) {
      error.value = err
      status.value = "CLOSED"
    }
  }

  function on(eventName: string, handler: (payload: any) => void): () => void {
    if (!customListeners.has(eventName)) {
      customListeners.set(eventName, new Set())
      if (eventSource && eventName !== "message") {
        eventSource.addEventListener(eventName, (e: any) => {
          lastEvent.value = eventName
          if (e.lastEventId) lastId.value = e.lastEventId
          const parsed = parseData(e.data)
          data.value = parsed
          dispatchToListeners(eventName, parsed)
        })
      }
    }

    customListeners.get(eventName)!.add(handler)

    return () => {
      const handlers = customListeners.get(eventName)
      if (handlers) {
        handlers.delete(handler)
        if (handlers.size === 0) {
          customListeners.delete(eventName)
        }
      }
    }
  }

  if (import.meta.client) {
    if (options.immediate !== false) {
      open()
    }

    if (typeof url !== "string") {
      watch(
        () => getUrl(),
        () => {
          open()
        },
      )
    }

    onBeforeUnmount(() => {
      close()
    })
  }

  return {
    data,
    status,
    error,
    lastEvent,
    lastId,
    open,
    close,
    on,
  }
}
