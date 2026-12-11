import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test"

// Mock virtual modules before server imports
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { createAI } from "../src/runtime/ai"
import { setCloudflareEnv } from "../src/runtime/bindings"
import { resolveAiGateway } from "../src/runtime/server/utils/ai"

describe("Workers AI Gateway Auto-Inference (Void Parity)", () => {
  const origGateway = process.env.CLOUDFLARE_AI_GATEWAY
  const origAiGw = process.env.AI_GATEWAY

  beforeEach(() => {
    delete process.env.CLOUDFLARE_AI_GATEWAY
    delete process.env.AI_GATEWAY
  })

  afterEach(() => {
    if (origGateway !== undefined) process.env.CLOUDFLARE_AI_GATEWAY = origGateway
    else delete process.env.CLOUDFLARE_AI_GATEWAY

    if (origAiGw !== undefined) process.env.AI_GATEWAY = origAiGw
    else delete process.env.AI_GATEWAY

    setCloudflareEnv({})
  })

  it("resolves undefined when no AI gateway is configured", () => {
    expect(resolveAiGateway()).toBeUndefined()
  })

  it("resolves gateway ID from CLOUDFLARE_AI_GATEWAY env var", () => {
    process.env.CLOUDFLARE_AI_GATEWAY = "my-company-gateway"
    const gw = resolveAiGateway()
    expect(gw).toBeDefined()
    expect(gw?.id).toBe("my-company-gateway")
    expect(gw?.skipCache).toBe(false)
  })

  it("prefers explicit gateway option over env var", () => {
    process.env.CLOUDFLARE_AI_GATEWAY = "env-gateway"
    const gw = resolveAiGateway({ id: "explicit-gateway", skipCache: true })
    expect(gw?.id).toBe("explicit-gateway")
    expect(gw?.skipCache).toBe(true)
  })

  it("routes ai.run through configured AI gateway automatically", async () => {
    process.env.CLOUDFLARE_AI_GATEWAY = "production-ai-gw"

    const runSpy = vi.fn().mockResolvedValue({ response: "AI Response" })
    const mockAiBinding = { run: runSpy }
    setCloudflareEnv({ AI: mockAiBinding })

    const ai = createAI()
    const res = await ai.run("@cf/meta/llama-3-8b-instruct", { prompt: "Hello" })

    expect(res).toEqual({ response: "AI Response" })
    expect(runSpy).toHaveBeenCalledWith(
      "@cf/meta/llama-3-8b-instruct",
      { prompt: "Hello" },
      expect.objectContaining({
        gateway: { id: "production-ai-gw", skipCache: false },
      }),
    )
  })
})
