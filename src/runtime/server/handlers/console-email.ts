import { defineHandler, readBody, setResponseStatus, useRuntimeConfig } from "nuxt/server"

import { clearDevMailbox, deleteDevEmail, getDevMailbox, sendMail } from "../utils/mail"

function isLoopbackIp(ip?: string | null): boolean {
  if (!ip) return true
  const normalized = ip.trim().toLowerCase()
  return (
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "::ffff:127.0.0.1" ||
    normalized === "localhost"
  )
}

function isLocalConsoleRequest(event: any): boolean {
  const procEnv = (globalThis as { process?: { env?: Record<string, string> } }).process?.env
  if (procEnv?.FLARE_CONSOLE_ALLOW_REMOTE === "1") return true
  const forwardedFor =
    event?.req?.headers?.get?.("x-forwarded-for") ||
    event?.request?.headers?.get?.("x-forwarded-for") ||
    event?.node?.req?.headers?.["x-forwarded-for"]
  if (forwardedFor) {
    const firstIp = String(forwardedFor).split(",")[0]
    if (!isLoopbackIp(firstIp)) return false
  }
  const remoteAddress =
    event?.node?.req?.socket?.remoteAddress || event?.context?.clientAddress || ""
  if (remoteAddress && !isLoopbackIp(String(remoteAddress))) {
    return false
  }
  return true
}

export default defineHandler(async (event) => {
  if (!isLocalConsoleRequest(event)) {
    setResponseStatus(event, 403)
    return {
      ok: false,
      error:
        "NuxtFlare Dev Console API is restricted to localhost requests. Set FLARE_CONSOLE_ALLOW_REMOTE=1 to allow remote access.",
    }
  }

  const rc = (useRuntimeConfig() as Record<string, any>)?.flare?.mail || {}
  const method = String(event?.req?.method || "GET").toUpperCase()

  if (method === "POST") {
    const body = (await readBody(event).catch(() => ({}))) as Record<string, unknown>
    const action = String(body.action || "")

    if (action === "clear") {
      clearDevMailbox()
      return { ok: true }
    }

    if (action === "delete") {
      const id = String(body.id || "")
      if (!id) return { ok: false, error: "Email id is required." }
      const deleted = deleteDevEmail(id)
      return { ok: deleted, error: deleted ? undefined : "Email not found." }
    }

    if (action === "send") {
      const to = String(body.to || "").trim()
      const subject = String(body.subject || "").trim()
      const from = String(body.from || rc.from || "noreply@flare.local").trim()
      const text = String(body.text || "")
      const html = String(body.html || "")

      if (!to || !subject) {
        return { ok: false, error: "`to` and `subject` are required." }
      }

      const result = await sendMail(
        {
          from,
          to,
          subject,
          text: text || undefined,
          html: html || undefined,
        },
        event,
      )
      return {
        ok: result.success,
        result,
        error:
          (result as { error?: string; errors?: string[] }).error ||
          (result as { errors?: string[] }).errors?.[0],
      }
    }

    return { ok: false, error: `Unknown action: ${action}` }
  }

  const messages = getDevMailbox()
  return {
    enabled: Boolean(rc.enabled),
    config: {
      provider: rc.provider || "cloudflare",
      from: rc.from || "noreply@flare.local",
      devMailbox: rc.devMailbox !== false,
    },
    messages,
  }
})
