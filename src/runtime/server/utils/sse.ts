import type { RequestEvent } from "nuxt/server"

export interface EventStreamMessage {
  id?: string
  event?: string
  retry?: number
  data?: any
}

export interface NuxtFlareEventStreamOptions {
  /**
   * Heartbeat interval in milliseconds. If set > 0, sends a `: ping\n\n` comment at this interval
   * to prevent proxy timeouts.
   *
   * @default 15000 (15 seconds)
   */
  heartbeat?: number | false
}

/** Server-Sent Events (SSE) stream wrapper for Cloudflare Workers, Node, and Web standard runtimes. */
export class NuxtFlareEventStream extends Response {
  private _writer: WritableStreamDefaultWriter<Uint8Array>
  private _encoder = new TextEncoder()
  private _closed = false
  private _closeCallbacks: Array<() => void> = []
  private _heartbeatTimer?: any

  constructor(event?: RequestEvent, options: NuxtFlareEventStreamOptions = {}) {
    const strategy = new CountQueuingStrategy({ highWaterMark: 100 })
    const transform = new TransformStream<Uint8Array, Uint8Array>(undefined, strategy, strategy)
    const headers = new Headers({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-cache, no-store, no-transform, must-revalidate, max-age=0",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    })

    super(transform.readable, {
      status: 200,
      headers,
    })

    this._writer = transform.writable.getWriter()

    this._writer.closed
      .catch(() => {})
      .finally(() => {
        this._cleanup()
      })

    // Listen to client disconnect if event context provides it
    if (event) {
      const req = (event as any).node?.req || (event as any).web?.request
      if (req?.signal?.addEventListener) {
        req.signal.addEventListener("abort", () => {
          this.close().catch(() => {})
        })
      }
    }

    // Set up heartbeat keepalive
    const heartbeatMs = options.heartbeat === false ? 0 : (options.heartbeat ?? 15000)
    if (heartbeatMs > 0) {
      this._heartbeatTimer = setInterval(() => {
        if (!this._closed) {
          this.pushComment("ping").catch(() => {
            this._cleanup()
          })
        }
      }, heartbeatMs)
    }
  }

  /** Push an event to the connected client. Objects are automatically JSON-serialized. */
  async push(data: any, options?: { event?: string; id?: string; retry?: number }): Promise<void> {
    if (this._closed) return

    let msg: EventStreamMessage
    if (
      typeof data === "object" &&
      data !== null &&
      ("data" in data || "event" in data || "id" in data) &&
      !options
    ) {
      msg = data
    } else {
      msg = { data, ...options }
    }

    let payload = ""

    if (msg.id !== undefined) {
      payload += `id: ${String(msg.id).replace(/\r\n|\r|\n/g, "")}\n`
    }
    if (msg.event) {
      payload += `event: ${String(msg.event).replace(/\r\n|\r|\n/g, "")}\n`
    }
    if (typeof msg.retry === "number") {
      payload += `retry: ${msg.retry}\n`
    }

    const rawData =
      typeof msg.data === "string"
        ? msg.data
        : msg.data === undefined
          ? ""
          : JSON.stringify(msg.data)

    const lines = rawData.split(/\r\n|\r|\n/)
    for (const line of lines) {
      payload += `data: ${line}\n`
    }
    payload += "\n"

    try {
      await this._writer.write(this._encoder.encode(payload))
    } catch {
      this._cleanup()
    }
  }

  /** Push an SSE comment (e.g. `: ping\n\n`) to keep connections alive through proxies. */
  async pushComment(comment: string): Promise<void> {
    if (this._closed) return
    const lines = comment.split(/\r\n|\r|\n/)
    const payload = lines.map((l) => `: ${l}\n`).join("") + "\n"
    try {
      await this._writer.write(this._encoder.encode(payload))
    } catch {
      this._cleanup()
    }
  }

  /** Register a callback fired when the stream closes or the client disconnects. */
  onClose(callback: () => void): void {
    if (this._closed) {
      callback()
      return
    }
    this._closeCallbacks.push(callback)
  }

  /** Gracefully close the event stream writer. */
  async close(): Promise<void> {
    if (this._closed) return
    this._cleanup()
    try {
      await this._writer.close()
    } catch {}
  }

  private _cleanup(): void {
    if (this._closed) return
    this._closed = true
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer)
      this._heartbeatTimer = undefined
    }
    for (const cb of this._closeCallbacks) {
      try {
        cb()
      } catch {}
    }
    this._closeCallbacks = []
  }
}

/**
 * Creates a Server-Sent Events (SSE) stream from a Nitro/H3 request event. Returns a Response
 * object that can be directly returned from defineEventHandler.
 *
 * @example
 *   ;```ts
 *   export default defineEventHandler((event) => {
 *     return createEventStream(event, async (stream) => {
 *       await stream.push({ status: "processing" })
 *       await stream.push({ status: "done", result: 42 })
 *       await stream.close()
 *     })
 *   })
 *   ```
 */
export function createEventStream(
  event?: RequestEvent,
  handler?: (stream: NuxtFlareEventStream) => Promise<void> | void,
  options?: NuxtFlareEventStreamOptions,
): NuxtFlareEventStream {
  const stream = new NuxtFlareEventStream(event, options)

  if (handler) {
    Promise.resolve(handler(stream)).catch((err) => {
      console.error("[flare:sse] Error in event stream handler:", err)
      stream.close().catch(() => {})
    })
  }

  return stream
}

/**
 * Defines a type-safe Server-Sent Events handler.
 *
 * @example
 *   ;```ts
 *   export default defineEventStream(async (event, stream) => {
 *     await stream.push({ message: "Hello from Cloudflare Workers SSE!" })
 *   })
 *   ```
 */
export function defineEventStream(
  handler: (event: RequestEvent, stream: NuxtFlareEventStream) => Promise<void> | void,
  options?: NuxtFlareEventStreamOptions,
) {
  return (event: RequestEvent) =>
    createEventStream(event, (stream) => handler(event, stream), options)
}
