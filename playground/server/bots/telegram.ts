/**
 * Zero-config bot webhook demo: server/bots/telegram.ts
 *
 * This file is auto-discovered by flare (server/bots/ convention) and mounted as a POST webhook at
 * /bots/telegram automatically.
 *
 * Set env var TELEGRAM_BOT_TOKEN in your .dev.vars for signature verification and auto-reply
 * support.
 *
 * The `agent` field wires incoming messages straight to the "assistant" agent — zero routing code
 * needed.
 */

export default defineBotHandler({
  provider: "telegram",

  // Auto-pilot: forward every inbound message to the agent and reply
  agent: "assistant",

  // Optional: derive a stable session ID per Telegram user so each user
  // gets their own agent conversation history.
  agentSessionId: (message) => `telegram:${message.userId ?? "anon"}`,

  // Optional: hook into messages for custom side-effects (logging, analytics)
  async onMessage(ctx) {
    console.log(`[bot/telegram] Message from ${ctx.message?.userId}:`, ctx.message?.text)
    // Return undefined to let the agent reply handle the response
  },
})
