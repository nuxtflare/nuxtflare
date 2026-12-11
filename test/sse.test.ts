import { describe, it, expect, vi } from "vite-plus/test"

import {
  NuxtFlareEventStream,
  createEventStream,
  defineEventStream,
} from "../src/runtime/server/utils/sse"

describe("Server-Sent Events (SSE) Runtime", () => {
  it("formats string events according to SSE specification", async () => {
    const stream = new NuxtFlareEventStream(undefined, { heartbeat: false })
    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()

    await stream.push("hello world")
    await stream.close()

    let output = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      output += decoder.decode(value)
    }

    expect(output).toBe("data: hello world\n\n")
  })

  it("automatically JSON-serializes objects pushed to the stream", async () => {
    const stream = new NuxtFlareEventStream(undefined, { heartbeat: false })
    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()

    await stream.push({ status: "processing", progress: 50 })
    await stream.close()

    let output = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      output += decoder.decode(value)
    }

    expect(output).toBe('data: {"status":"processing","progress":50}\n\n')
  })

  it("handles custom event types, IDs, and retry intervals", async () => {
    const stream = new NuxtFlareEventStream(undefined, { heartbeat: false })
    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()

    await stream.push(
      { message: "new order" },
      { event: "order_created", id: "msg_123", retry: 5000 },
    )
    await stream.close()

    let output = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      output += decoder.decode(value)
    }

    expect(output).toContain("id: msg_123\n")
    expect(output).toContain("event: order_created\n")
    expect(output).toContain("retry: 5000\n")
    expect(output).toContain('data: {"message":"new order"}\n\n')
  })

  it("handles multiline string data correctly", async () => {
    const stream = new NuxtFlareEventStream(undefined, { heartbeat: false })
    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()

    await stream.push("Line 1\nLine 2\r\nLine 3")
    await stream.close()

    let output = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      output += decoder.decode(value)
    }

    expect(output).toBe("data: Line 1\ndata: Line 2\ndata: Line 3\n\n")
  })

  it("pushes comments for heartbeats / keep-alive", async () => {
    const stream = new NuxtFlareEventStream(undefined, { heartbeat: false })
    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()

    await stream.pushComment("keepalive")
    await stream.close()

    let output = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      output += decoder.decode(value)
    }

    expect(output).toBe(": keepalive\n\n")
  })

  it("triggers onClose callbacks when stream is closed", async () => {
    const stream = new NuxtFlareEventStream(undefined, { heartbeat: false })
    const onCloseSpy = vi.fn()

    stream.onClose(onCloseSpy)
    expect(onCloseSpy).not.toHaveBeenCalled()

    await stream.close()
    expect(onCloseSpy).toHaveBeenCalledTimes(1)
  })

  it("createEventStream runs handler callback and returns Response", async () => {
    const stream = createEventStream(
      undefined,
      async (s) => {
        await s.push({ step: 1 })
        await s.push({ step: 2 })
        await s.close()
      },
      { heartbeat: false },
    )

    expect(stream).toBeInstanceOf(Response)
    expect(stream.headers.get("Content-Type")).toContain("text/event-stream")

    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()

    let output = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      output += decoder.decode(value)
    }

    expect(output).toContain('data: {"step":1}\n\n')
    expect(output).toContain('data: {"step":2}\n\n')
  })

  it("defineEventStream returns an event handler function", async () => {
    const handler = defineEventStream(
      async (_event, stream) => {
        await stream.push("streaming from defineEventStream")
        await stream.close()
      },
      { heartbeat: false },
    )

    const res = handler({} as any)
    expect(res).toBeInstanceOf(Response)
  })
})
