import { mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect, vi, beforeEach } from "vite-plus/test"

// Stub virtual modules used by ai.ts
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import {
  defineBotHandler,
  verifyTelegramSecret,
  verifyGitHubWebhookSignature,
  verifySlackSignature,
} from "../src/runtime/server/utils/bots"
import { findBotFiles } from "../src/utils/bots"

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeTmpDir(name: string): string {
  const dir = join(tmpdir(), `flare-bots-test-${name}-${Date.now()}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

function makeLayer(cwd: string) {
  return { cwd, config: { rootDir: cwd } }
}

function createMockEvent(options: {
  url?: string
  method?: string
  headers?: Record<string, string>
  query?: Record<string, string>
  body?: string
}) {
  const method = options.method || "POST"
  const url = options.url || "http://localhost/api/bots/webhook"
  const rawHeaders = options.headers || {}
  const headers = new Headers(rawHeaders)
  const bodyText = options.body || ""

  return {
    url: new URL(url),
    method,
    req: {
      url,
      method,
      headers,
    },
    node: {
      req: {
        url,
        method,
        headers: rawHeaders,
      },
    },
    request: {
      url,
      method,
      text: async () => bodyText,
      clone: () => ({ text: async () => bodyText }),
      headers,
    },
    context: {
      cloudflare: {
        env: {},
      },
    },
    __query: options.query || {},
  } as any
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("Zero-Config Bot Webhook Discovery (server/bots/)", () => {
  let tmpBase: string

  beforeEach(() => {
    tmpBase = makeTmpDir("discovery")
  })

  it("returns empty array when neither server/bots nor server/bot exists", () => {
    const layer = makeLayer(tmpBase)
    const bots = findBotFiles([layer])
    expect(bots).toEqual([])
  })

  it("discovers all bot files in server/bots/", () => {
    const botsDir = join(tmpBase, "server", "bots")
    mkdirSync(botsDir, { recursive: true })
    writeFileSync(
      join(botsDir, "telegram.ts"),
      "export default defineBotHandler({ provider: 'telegram' })",
    )
    writeFileSync(
      join(botsDir, "slack.ts"),
      "export default defineBotHandler({ provider: 'slack' })",
    )
    writeFileSync(join(botsDir, "README.md"), "# Bots")

    const bots = findBotFiles([makeLayer(tmpBase)])
    const names = bots.map((b) => b.name).sort()
    expect(names).toEqual(["slack", "telegram"])
    expect(bots[0].route).toBe("/api/bots/slack")
    expect(bots[1].route).toBe("/api/bots/telegram")
  })

  it("supports singular server/bot/ directory alias", () => {
    const botDir = join(tmpBase, "server", "bot")
    mkdirSync(botDir, { recursive: true })
    writeFileSync(
      join(botDir, "discord.ts"),
      "export default defineBotHandler({ provider: 'discord' })",
    )

    const bots = findBotFiles([makeLayer(tmpBase)])
    expect(bots.length).toBe(1)
    expect(bots[0].name).toBe("discord")
    expect(bots[0].route).toBe("/api/bots/discord")
  })

  it("strips HTTP method suffixes like .post.ts from name and route", () => {
    const botsDir = join(tmpBase, "server", "bots")
    mkdirSync(botsDir, { recursive: true })
    writeFileSync(
      join(botsDir, "telegram.post.ts"),
      "export default defineBotHandler({ provider: 'telegram' })",
    )
    writeFileSync(
      join(botsDir, "github.post.ts"),
      "export default defineBotHandler({ provider: 'github' })",
    )

    const bots = findBotFiles([makeLayer(tmpBase)])
    const names = bots.map((b) => b.name).sort()
    expect(names).toEqual(["github", "telegram"])
    expect(bots.find((b) => b.name === "telegram")?.route).toBe("/api/bots/telegram")
  })

  it("ignores .d.ts files", () => {
    const botsDir = join(tmpBase, "server", "bots")
    mkdirSync(botsDir, { recursive: true })
    writeFileSync(join(botsDir, "telegram.ts"), "export default {}")
    writeFileSync(join(botsDir, "telegram.d.ts"), "export declare const handler: any")

    const bots = findBotFiles([makeLayer(tmpBase)])
    expect(bots.length).toBe(1)
  })

  it("respects custom base path option", () => {
    const botsDir = join(tmpBase, "server", "bots")
    mkdirSync(botsDir, { recursive: true })
    writeFileSync(join(botsDir, "slack.ts"), "export default {}")

    const bots = findBotFiles([makeLayer(tmpBase)], { path: "/webhooks/bot" })
    expect(bots[0].route).toBe("/webhooks/bot/slack")
  })

  it("later layers override earlier layers for same bot name", () => {
    const baseDir = makeTmpDir("base")
    const extDir = makeTmpDir("ext")

    mkdirSync(join(baseDir, "server", "bots"), { recursive: true })
    mkdirSync(join(extDir, "server", "bots"), { recursive: true })

    writeFileSync(join(baseDir, "server", "bots", "telegram.ts"), "// base")
    writeFileSync(join(extDir, "server", "bots", "telegram.ts"), "// ext")

    const bots = findBotFiles([makeLayer(baseDir), makeLayer(extDir)])
    expect(bots.length).toBe(1)
    expect(bots[0].file.replace(/\\/g, "/")).toContain(extDir.replace(/\\/g, "/"))
  })

  it("re-exports findBotFiles from the main module entry", async () => {
    const mod = await import("../src/module")
    expect(typeof mod.findBotFiles).toBe("function")
  })
})

describe("Bot Handshake & Security Verification (defineBotHandler)", () => {
  it("verifies Telegram secret token header with timing safe comparison", () => {
    expect(verifyTelegramSecret("my_secret", "my_secret")).toBe(true)
    expect(verifyTelegramSecret("my_secret", "wrong_secret")).toBe(false)
    expect(verifyTelegramSecret("", "test")).toBe(false)
  })

  it("verifies GitHub HMAC-SHA256 signature", async () => {
    const secret = "gh_secret_123"
    const payload = JSON.stringify({ action: "opened", issue: { number: 42 } })

    // Compute valid signature
    const enc = new TextEncoder()
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    )
    const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload))
    const hex = Array.from(new Uint8Array(sig))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
    const validHeader = `sha256=${hex}`

    const isValid = await verifyGitHubWebhookSignature(secret, payload, validHeader)
    expect(isValid).toBe(true)

    const isInvalid = await verifyGitHubWebhookSignature(secret, payload, "sha256=invalid")
    expect(isInvalid).toBe(false)
  })

  it("handles Slack url_verification challenge automatically", async () => {
    const handler = defineBotHandler({
      provider: "slack",
    })

    const event = createMockEvent({
      body: JSON.stringify({
        type: "url_verification",
        token: "verification_token",
        challenge: "challenge_code_12345",
      }),
      headers: { "content-type": "application/json" },
    })

    const result = await handler(event)
    expect(result).toEqual({ challenge: "challenge_code_12345" })
  })

  it("handles Discord interaction PING challenge (type: 1 -> type: 1 PONG)", async () => {
    const handler = defineBotHandler({
      provider: "discord",
    })

    const event = createMockEvent({
      body: JSON.stringify({ type: 1 }),
      headers: { "content-type": "application/json" },
    })

    const result = await handler(event)
    expect(result).toEqual({ type: 1 })
  })

  it("dispatches incoming message to custom onMessage hook with normalized message", async () => {
    let capturedMessage: any = null

    const handler = defineBotHandler({
      provider: "telegram",
      async onMessage({ message, reply }) {
        capturedMessage = message
        return { custom: true, echo: message?.text }
      },
    })

    const event = createMockEvent({
      body: JSON.stringify({
        update_id: 1001,
        message: {
          message_id: 42,
          from: { id: 12345, first_name: "John", last_name: "Doe", username: "johndoe" },
          chat: { id: 98765, type: "private" },
          text: "/help me please",
        },
      }),
      headers: { "content-type": "application/json" },
    })

    const result = await handler(event)
    expect(result).toEqual({ custom: true, echo: "/help me please" })
    expect(capturedMessage).toBeDefined()
    expect(capturedMessage.chatId).toBe("98765")
    expect(capturedMessage.isCommand).toBe(true)
    expect(capturedMessage.command).toBe("/help")
    expect(capturedMessage.args).toEqual(["me", "please"])
    expect(capturedMessage.sender?.username).toBe("johndoe")
  })
})
