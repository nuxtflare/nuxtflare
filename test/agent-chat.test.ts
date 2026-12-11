import { describe, it, expect, vi, beforeEach } from "vite-plus/test"

import { useAgentChat, useChat } from "../src/runtime/app/composables/chat"

describe("AI Gateway & Streaming UI Primitives (useAgentChat)", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it("exports useAgentChat as an alias for useChat", () => {
    expect(useAgentChat).toBe(useChat)
  })

  it("initializes with initialMessages, status idle, and reactive properties", () => {
    const { messages, status, isLoading, input, abort, retry } = useAgentChat({
      initialMessages: [
        { id: "1", role: "assistant", content: "Hello! How can I help you today?" },
      ],
      loadHistory: false,
    })

    expect(messages.value.length).toBe(1)
    expect(messages.value[0].content).toBe("Hello! How can I help you today?")
    expect(status.value).toBe("idle")
    expect(isLoading.value).toBe(false)
    expect(input.value).toBe("")
    expect(typeof abort).toBe("function")
    expect(typeof retry).toBe("function")
  })

  it("handles streaming SSE events: text-delta, tool-call, and tool-result", async () => {
    const sseChunks = [
      `event: text-delta\ndata: {"delta": "Hello"}\n\n`,
      `event: tool-call\ndata: {"id": "call_1", "name": "searchDocs", "arguments": {"query": "auth"}}\n\n`,
      `event: tool-result\ndata: {"id": "call_1", "name": "searchDocs", "result": {"found": 3}}\n\n`,
      `event: text-delta\ndata: {"delta": " world!"}\n\n`,
      `event: done\ndata: {}\n\n`,
    ]

    const encoder = new TextEncoder()
    const readable = new ReadableStream({
      start(controller) {
        for (const chunk of sseChunks) {
          controller.enqueue(encoder.encode(chunk))
        }
        controller.close()
      },
    })

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      body: readable,
    }) as any

    const deltas: string[] = []
    const toolCalls: any[] = []
    const toolResults: any[] = []

    const { messages, send, status, isLoading } = useAgentChat({
      loadHistory: false,
      gateway: { id: "my-gateway", skipCache: true },
      onDelta: (d) => deltas.push(d),
      onToolCall: (tc) => toolCalls.push(tc),
      onToolResult: (tr) => toolResults.push(tr),
    })

    await send("How do I use auth?")

    // Check that fetch received gateway options in the request payload
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/agents/default/chat",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining(`"gateway":{"id":"my-gateway","skipCache":true}`),
      }),
    )

    // User message + assistant message
    expect(messages.value.length).toBe(2)
    expect(messages.value[0].role).toBe("user")
    expect(messages.value[0].content).toBe("How do I use auth?")

    const assistantMsg = messages.value[1]
    expect(assistantMsg.role).toBe("assistant")
    expect(assistantMsg.content).toBe("Hello world!")
    expect(assistantMsg.toolCalls?.length).toBe(1)
    expect(assistantMsg.toolCalls?.[0].name).toBe("searchDocs")

    expect(deltas).toEqual(["Hello", " world!"])
    expect(toolCalls.length).toBe(1)
    expect(toolResults.length).toBe(1)
    expect(toolResults[0].result).toEqual({ found: 3 })
    expect(status.value).toBe("idle")
    expect(isLoading.value).toBe(false)
  })

  it("aborts active stream when abort() is called", async () => {
    let abortObserved = false

    let streamController: ReadableStreamDefaultController | null = null
    const readable = new ReadableStream({
      start(controller) {
        streamController = controller
      },
      cancel() {
        abortObserved = true
      },
    })

    global.fetch = vi.fn().mockImplementation((_url, opts) => {
      opts?.signal?.addEventListener("abort", () => {
        abortObserved = true
        try {
          streamController?.error(new DOMException("The operation was aborted.", "AbortError"))
        } catch {}
      })
      return Promise.resolve({
        ok: true,
        body: readable,
      })
    })

    const { send, abort, status } = useAgentChat({ loadHistory: false })

    const sendPromise = send("Long prompt")
    expect(status.value).toBe("streaming")

    abort()
    await sendPromise

    expect(abortObserved).toBe(true)
    expect(status.value).toBe("idle")
  })
})
