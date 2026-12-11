import {
  defineEventHandler,
  getRequestHeader,
  getQuery,
  createError,
  type RequestEvent,
  type EventHandler,
} from "nuxt/server"

import type {
  BotProvider,
  BotHandlerConfig,
  BotContext,
  BotMessage,
  BotReplyOptions,
} from "../../../types"
import { getCloudflareEnv } from "../../bindings"
import { useAgent } from "./ai"
import { timingSafeEqualString } from "./crypto"

// ══════════════════════════════════════════════════════════════════════════════
// Cryptographic Webhook Signature Verifiers (Native Web Crypto)
// ══════════════════════════════════════════════════════════════════════════════

/** Computes an HMAC-SHA256 hex signature using native Web Crypto. */
async function computeHmacSha256Hex(secret: string, data: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(data))
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

/** Converts a hexadecimal string into a Uint8Array byte array. */
function hexToBytes(hex: string): Uint8Array {
  const cleanHex = hex.startsWith("0x") ? hex.slice(2) : hex
  const bytes = new Uint8Array(Math.floor(cleanHex.length / 2))
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(cleanHex.substring(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

/** Verifies a Slack signature (v0=...) against the signing secret with timestamp replay protection. */
export async function verifySlackSignature(
  signingSecret: string,
  timestamp: string | number,
  body: string,
  signature: string,
): Promise<boolean> {
  if (!signingSecret || !timestamp || !signature) return false
  const now = Math.floor(Date.now() / 1000)
  const ts = typeof timestamp === "number" ? timestamp : parseInt(timestamp, 10)
  if (isNaN(ts) || Math.abs(now - ts) > 300) return false // 5 minutes replay threshold

  const baseString = `v0:${ts}:${body}`
  const hash = await computeHmacSha256Hex(signingSecret, baseString)
  const expected = `v0=${hash}`
  return timingSafeEqualString(signature, expected)
}

/** Verifies a GitHub bot webhook signature (sha256=...). */
export async function verifyGitHubWebhookSignature(
  secret: string,
  body: string,
  signatureHeader: string,
): Promise<boolean> {
  if (!secret || !signatureHeader) return false
  const hash = await computeHmacSha256Hex(secret, body)
  const expected = `sha256=${hash}`
  return timingSafeEqualString(signatureHeader, expected)
}

/** Verifies a Discord Ed25519 signature using native Web Crypto. */
export async function verifyDiscordSignature(
  publicKeyHex: string,
  timestamp: string,
  body: string,
  signatureHex: string,
): Promise<boolean> {
  if (!publicKeyHex || !timestamp || !signatureHex) return false
  try {
    const keyBytes = hexToBytes(publicKeyHex)
    const sigBytes = hexToBytes(signatureHex)
    const dataBytes = new TextEncoder().encode(timestamp + body)

    let key: CryptoKey
    try {
      key = await crypto.subtle.importKey("raw", keyBytes as any, { name: "Ed25519" }, false, [
        "verify",
      ])
    } catch {
      key = await crypto.subtle.importKey(
        "raw",
        keyBytes as any,
        { name: "NODE-ED25519" } as any,
        false,
        ["verify"],
      )
    }

    return await crypto.subtle.verify(
      { name: key.algorithm.name } as any,
      key,
      sigBytes as any,
      dataBytes as any,
    )
  } catch {
    return false
  }
}

/** Verifies a Telegram secret token against the x-telegram-bot-api-secret-token header. */
export function verifyTelegramSecret(secretToken: string, headerToken: string): boolean {
  if (!secretToken || !headerToken) return false
  return timingSafeEqualString(secretToken, headerToken)
}

/** Verifies a WhatsApp Cloud API webhook signature (sha256=...). */
export async function verifyWhatsAppSignature(
  appSecret: string,
  body: string,
  signatureHeader: string,
): Promise<boolean> {
  if (!appSecret || !signatureHeader) return false
  const hash = await computeHmacSha256Hex(appSecret, body)
  const expected = `sha256=${hash}`
  return timingSafeEqualString(signatureHeader, expected)
}

function allowUnconfiguredWebhookSecret(provider: BotProvider): boolean {
  const isDevOrTest =
    import.meta.dev || (typeof process !== "undefined" && process.env?.NODE_ENV === "test")
  if (!isDevOrTest) {
    console.warn(`[flare:bots] Rejecting ${provider} webhook: no signing secret configured`)
  }
  return isDevOrTest
}

/** Verifies incoming webhook signature according to provider rules. */
export async function verifyWebhookSignature(
  provider: BotProvider,
  event: RequestEvent,
  rawBody: string,
  secret?: string,
): Promise<boolean> {
  const env = getCloudflareEnv(event)

  switch (provider) {
    case "telegram": {
      const sec =
        secret ||
        env.TELEGRAM_SECRET_TOKEN ||
        (globalThis as any).process?.env?.TELEGRAM_SECRET_TOKEN
      if (!sec) return allowUnconfiguredWebhookSecret(provider)
      const header = getRequestHeader(event, "x-telegram-bot-api-secret-token") || ""
      return verifyTelegramSecret(sec, header)
    }

    case "slack": {
      const sec =
        secret || env.SLACK_SIGNING_SECRET || (globalThis as any).process?.env?.SLACK_SIGNING_SECRET
      if (!sec) return allowUnconfiguredWebhookSecret(provider)
      const sig = getRequestHeader(event, "x-slack-signature") || ""
      const ts = getRequestHeader(event, "x-slack-request-timestamp") || ""
      return await verifySlackSignature(sec, ts, rawBody, sig)
    }

    case "discord": {
      const pk =
        secret || env.DISCORD_PUBLIC_KEY || (globalThis as any).process?.env?.DISCORD_PUBLIC_KEY
      if (!pk) return allowUnconfiguredWebhookSecret(provider)
      const sig = getRequestHeader(event, "x-signature-ed25519") || ""
      const ts = getRequestHeader(event, "x-signature-timestamp") || ""
      return await verifyDiscordSignature(pk, ts, rawBody, sig)
    }

    case "github": {
      const sec =
        secret ||
        env.GITHUB_WEBHOOK_SECRET ||
        (globalThis as any).process?.env?.GITHUB_WEBHOOK_SECRET
      if (!sec) return allowUnconfiguredWebhookSecret(provider)
      const sig = getRequestHeader(event, "x-hub-signature-256") || ""
      return await verifyGitHubWebhookSignature(sec, rawBody, sig)
    }

    case "whatsapp": {
      const sec =
        secret || env.WHATSAPP_APP_SECRET || (globalThis as any).process?.env?.WHATSAPP_APP_SECRET
      if (!sec) return allowUnconfiguredWebhookSecret(provider)
      const sig = getRequestHeader(event, "x-hub-signature-256") || ""
      return await verifyWhatsAppSignature(sec, rawBody, sig)
    }

    case "generic":
    default: {
      const sec = secret || env.WEBHOOK_SECRET || (globalThis as any).process?.env?.WEBHOOK_SECRET
      if (!sec) return allowUnconfiguredWebhookSecret(provider)
      const sig =
        getRequestHeader(event, "x-webhook-signature") ||
        getRequestHeader(event, "x-hub-signature-256") ||
        getRequestHeader(event, "authorization")?.replace(/^Bearer\s+/i, "") ||
        ""
      if (sig.startsWith("sha256=")) {
        return await verifyGitHubWebhookSignature(sec, rawBody, sig)
      }
      return timingSafeEqualString(sec, sig)
    }
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// Outbound Messaging Helpers
// ══════════════════════════════════════════════════════════════════════════════

/** Dispatches a message to Telegram using Bot API */
export async function sendTelegramMessage(
  botToken: string,
  chatId: string | number,
  text: string,
  options?: BotReplyOptions,
): Promise<any> {
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`
  const body: Record<string, any> = {
    chat_id: chatId,
    text,
    parse_mode: options?.parseMode || "HTML",
  }
  if (options?.replyToMessageId) {
    body.reply_to_message_id = options.replyToMessageId
  }
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  return await res.json()
}

/** Dispatches a message to Slack via chat.postMessage or response_url */
export async function sendSlackMessage(
  target: string, // botToken or response_url
  channelOrPayload: string | Record<string, any>,
  text?: string,
  options?: BotReplyOptions,
): Promise<any> {
  if (target.startsWith("https://hooks.slack.com/") || target.startsWith("https://")) {
    // Reply via response_url
    const res = await fetch(target, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: typeof channelOrPayload === "string" ? channelOrPayload : text,
        response_type: options?.ephemeral ? "ephemeral" : "in_channel",
      }),
    })
    return await res.text()
  }

  // Reply via Slack Web API
  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${target}`,
    },
    body: JSON.stringify({
      channel:
        typeof channelOrPayload === "string" ? channelOrPayload : (channelOrPayload as any).channel,
      text: text || "",
    }),
  })
  return await res.json()
}

/** Dispatches a message to WhatsApp via Cloud API */
export async function sendWhatsAppMessage(
  accessToken: string,
  phoneNumberId: string,
  to: string,
  text: string,
): Promise<any> {
  const url = `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body: text },
    }),
  })
  return await res.json()
}

// ══════════════════════════════════════════════════════════════════════════════
// Normalized Bot Message Parsers
// ══════════════════════════════════════════════════════════════════════════════

function normalizeMessage(provider: BotProvider, payload: any): BotMessage | undefined {
  if (!payload || typeof payload !== "object") return undefined

  switch (provider) {
    case "telegram": {
      const msg = payload.message || payload.edited_message || payload.channel_post
      if (!msg) return undefined
      const text = msg.text || msg.caption || ""
      const isCmd = text.startsWith("/")
      const parts = text.trim().split(/\s+/)
      const command = isCmd ? parts[0] : undefined
      const args = isCmd ? parts.slice(1) : undefined

      return {
        id: String(msg.message_id),
        text,
        chatId: String(msg.chat?.id || ""),
        channelId: String(msg.chat?.id || ""),
        sender: msg.from
          ? {
              id: String(msg.from.id),
              name: [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" "),
              username: msg.from.username,
            }
          : undefined,
        isCommand: isCmd,
        command,
        args,
        raw: msg,
      }
    }

    case "slack": {
      // Event API message
      if (payload.event && payload.event.type === "message" && !payload.event.bot_id) {
        const ev = payload.event
        return {
          id: String(ev.ts || ""),
          text: ev.text || "",
          chatId: String(ev.channel || ""),
          channelId: String(ev.channel || ""),
          sender: ev.user ? { id: String(ev.user) } : undefined,
          raw: ev,
        }
      }
      // Slash command
      if (payload.command) {
        return {
          id: String(payload.trigger_id || Date.now()),
          text: payload.text || "",
          chatId: String(payload.channel_id || ""),
          channelId: String(payload.channel_id || ""),
          sender: { id: String(payload.user_id || ""), username: payload.user_name },
          isCommand: true,
          command: payload.command,
          args: payload.text ? payload.text.trim().split(/\s+/) : [],
          raw: payload,
        }
      }
      return undefined
    }

    case "discord": {
      if (payload.type === 2) {
        // Application Command
        const data = payload.data || {}
        return {
          id: String(payload.id || ""),
          text: data.name || "",
          chatId: String(payload.channel_id || ""),
          channelId: String(payload.channel_id || ""),
          sender: payload.member?.user
            ? {
                id: String(payload.member.user.id),
                username: payload.member.user.username,
              }
            : undefined,
          isCommand: true,
          command: `/${data.name}`,
          raw: payload,
        }
      }
      return undefined
    }

    case "whatsapp": {
      const entry = payload.entry?.[0]
      const change = entry?.changes?.[0]
      const message = change?.value?.messages?.[0]
      if (!message) return undefined
      const contact = change?.value?.contacts?.[0]

      return {
        id: String(message.id || ""),
        text: message.text?.body || "",
        chatId: String(message.from || ""),
        channelId: String(change?.value?.metadata?.phone_number_id || ""),
        sender: {
          id: String(message.from || ""),
          name: contact?.profile?.name,
        },
        raw: message,
      }
    }

    case "github": {
      // GitHub issue comment / push / PR
      const comment = payload.comment
      const issue = payload.issue
      if (comment && comment.body) {
        return {
          id: String(comment.id),
          text: comment.body,
          chatId: String(issue?.number || payload.repository?.full_name || ""),
          sender: comment.user
            ? {
                id: String(comment.user.id),
                username: comment.user.login,
                avatarUrl: comment.user.avatar_url,
              }
            : undefined,
          raw: comment,
        }
      }
      return undefined
    }

    case "generic":
    default: {
      if (payload.text || payload.message) {
        return {
          id: String(payload.id || Date.now()),
          text: typeof payload.text === "string" ? payload.text : String(payload.message || ""),
          chatId: String(payload.chatId || payload.chat_id || payload.channelId || "default"),
          sender: payload.sender,
          raw: payload,
        }
      }
      return undefined
    }
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// defineBotHandler Event Handler Factory
// ══════════════════════════════════════════════════════════════════════════════

async function readEventRawBody(event: RequestEvent | any): Promise<string> {
  if (event.request?.text) {
    try {
      return await event.request.clone().text()
    } catch {
      try {
        return await event.request.text()
      } catch {}
    }
  }
  if (typeof event.node?.req?.text === "function") {
    return await event.node.req.text()
  }
  if (event.node?.req) {
    return new Promise((resolve) => {
      let data = ""
      event.node.req.on("data", (chunk: any) => {
        data += chunk
      })
      event.node.req.on("end", () => resolve(data))
      event.node.req.on("error", () => resolve(""))
    })
  }
  return ""
}

/**
 * Define an edge bot and webhook handler for Telegram, Slack, Discord, WhatsApp, or GitHub.
 *
 * Automatically validates cryptographic signatures using native Web Crypto, solves platform
 * verification challenges, normalizes inbound messages, and optionally auto-wires into NuxtFlare
 * Agents (`useAgent()`).
 *
 * @example
 *   ;```ts
 *   // server/routes/bot/telegram.post.ts
 *   export default defineBotHandler({
 *     provider: "telegram",
 *     agent: "support", // Auto-pilot: forwarded to agent, reply sent to user
 *   })
 *   ```
 */
export function defineBotHandler<TPayload = any>(config: BotHandlerConfig<TPayload>): EventHandler {
  return defineEventHandler(async (event: RequestEvent) => {
    const ev = event as any
    const method = (ev.method || ev.node?.req?.method || "GET").toUpperCase()
    const env = getCloudflareEnv(event)

    // 1. WhatsApp / Meta Cloud API GET Challenge Verification
    if (config.provider === "whatsapp" && method === "GET") {
      const query = getQuery(event)
      const mode = query["hub.mode"]
      const token = query["hub.verify_token"]
      const challenge = query["hub.challenge"]

      const expectedToken =
        config.verifyToken ||
        env.WHATSAPP_VERIFY_TOKEN ||
        (globalThis as any).process?.env?.WHATSAPP_VERIFY_TOKEN

      if (
        mode === "subscribe" &&
        token &&
        expectedToken &&
        timingSafeEqualString(String(token), expectedToken)
      ) {
        return String(challenge || "")
      }
      throw createError({ statusCode: 403, statusMessage: "Verification token mismatch" })
    }

    // 2. Read Raw Body
    const rawBody = (await readEventRawBody(event)) || ""

    // 3. Verify Signature
    if (config.verifySignature) {
      const isValid = await config.verifySignature(event, rawBody)
      if (!isValid) {
        throw createError({ statusCode: 401, statusMessage: "Invalid webhook signature" })
      }
    } else {
      const isValid = await verifyWebhookSignature(config.provider, event, rawBody, config.secret)
      if (!isValid) {
        throw createError({ statusCode: 401, statusMessage: "Invalid webhook signature" })
      }
    }

    // 4. Parse Payload
    let payload: any = {}
    if (rawBody) {
      const contentType = getRequestHeader(event, "content-type") || ""
      if (contentType.includes("application/x-www-form-urlencoded")) {
        const params = new URLSearchParams(rawBody)
        const parsed: Record<string, any> = {}
        for (const [k, v] of params.entries()) {
          parsed[k] = v
        }
        payload = parsed
      } else {
        try {
          payload = JSON.parse(rawBody)
        } catch {
          payload = { raw: rawBody }
        }
      }
    }

    // 5. Handle Platform Handshakes & Pings
    // Slack URL Verification Challenge
    if (config.provider === "slack" && payload?.type === "url_verification") {
      return { challenge: payload.challenge }
    }

    // Discord Interaction PING (type: 1) -> PONG (type: 1)
    if (config.provider === "discord" && payload?.type === 1) {
      return { type: 1 }
    }

    // 6. Build Context & Normalized Message
    const message = normalizeMessage(config.provider, payload)
    const query = getQuery(event)
    const headers: Record<string, string | undefined> = {}
    if (ev.node?.req?.headers) {
      for (const [k, v] of Object.entries(ev.node.req.headers)) {
        headers[k.toLowerCase()] = Array.isArray(v) ? (v as any)[0] : (v as string | undefined)
      }
    } else if (ev.request?.headers) {
      ev.request.headers.forEach((v: string, k: string) => {
        headers[k.toLowerCase()] = v
      })
    }

    // Reply helper
    const reply = async (textOrOptions: string | BotReplyOptions) => {
      const opts: BotReplyOptions =
        typeof textOrOptions === "string" ? { text: textOrOptions } : textOrOptions
      const text = opts.text

      switch (config.provider) {
        case "telegram": {
          const token =
            config.botToken ||
            env.TELEGRAM_BOT_TOKEN ||
            (globalThis as any).process?.env?.TELEGRAM_BOT_TOKEN
          if (!token)
            throw new Error("[defineBotHandler] TELEGRAM_BOT_TOKEN is required to send replies")
          const targetChatId = message?.chatId || payload.chat_id || payload.chat?.id
          if (!targetChatId)
            throw new Error("[defineBotHandler] Chat ID not found for Telegram reply")
          return await sendTelegramMessage(token, targetChatId, text, opts)
        }

        case "slack": {
          const token =
            config.botToken ||
            env.SLACK_BOT_TOKEN ||
            (globalThis as any).process?.env?.SLACK_BOT_TOKEN
          const responseUrl = payload.response_url
          if (responseUrl) {
            return await sendSlackMessage(responseUrl, text, undefined, opts)
          }
          if (token && message?.chatId) {
            return await sendSlackMessage(token, message.chatId, text, opts)
          }
          return { text }
        }

        case "whatsapp": {
          const token =
            config.botToken ||
            env.WHATSAPP_ACCESS_TOKEN ||
            (globalThis as any).process?.env?.WHATSAPP_ACCESS_TOKEN
          const phoneId =
            config.phoneNumberId ||
            env.WHATSAPP_PHONE_NUMBER_ID ||
            (globalThis as any).process?.env?.WHATSAPP_PHONE_NUMBER_ID
          if (!token || !phoneId) {
            throw new Error(
              "[defineBotHandler] WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID are required to send replies",
            )
          }
          const to = message?.chatId
          if (!to)
            throw new Error(
              "[defineBotHandler] Recipient phone number not found for WhatsApp reply",
            )
          return await sendWhatsAppMessage(token, phoneId, to, text)
        }

        case "discord": {
          // Discord interactions expect immediate or deferred response
          return {
            type: 4, // CHANNEL_MESSAGE_WITH_SOURCE
            data: {
              content: text,
              flags: opts.ephemeral ? 64 : undefined,
            },
          }
        }

        case "generic":
        case "github":
        default: {
          return { reply: text }
        }
      }
    }

    const ctx: BotContext<TPayload> = {
      provider: config.provider,
      event,
      rawBody,
      payload,
      message,
      query,
      headers,
      reply,
      agent: (agentName: string, id?: string) => {
        const sessionId = id || message?.chatId || "default"
        return useAgent(agentName, sessionId, event)
      },
    }

    // 7. Auto-Wired NuxtFlare Agent Support
    if (config.agent && message?.text) {
      try {
        const sessionId = config.agentSessionId
          ? config.agentSessionId(message, event)
          : message.chatId || "default"
        const agentClient = useAgent(config.agent, sessionId, event)
        const agentRes = await agentClient.chat(message.text)
        const agentData = (await agentRes.json()) as any
        const replyText = agentData.reply || agentData.response || ""
        if (replyText) {
          const replyResult = await reply(replyText)
          if (config.provider === "discord") {
            return replyResult
          }
        }
      } catch (agentErr: any) {
        console.error(`[defineBotHandler] Agent execution failed:`, agentErr)
      }
    }

    // 8. Custom Hooks
    if (message && config.onMessage) {
      const hookResult = await config.onMessage(ctx)
      if (hookResult !== undefined) {
        return hookResult
      }
    }

    if (config.onEvent) {
      const eventName =
        getRequestHeader(event, "x-github-event") ||
        payload.event?.type ||
        payload.type ||
        "message"
      const eventResult = await config.onEvent(eventName, ctx)
      if (eventResult !== undefined) {
        return eventResult
      }
    }

    return { ok: true }
  })
}
