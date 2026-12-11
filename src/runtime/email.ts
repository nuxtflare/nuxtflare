import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type {
  EmailSenderIdentity,
  NuxtFlareEmail,
  SendEmailBinding,
  SendEmailOptions,
  SendEmailResult,
} from "./types/email"
import type { CFEvent } from "./types/index"

export type {
  EmailSenderIdentity,
  InboundEmailContext,
  InboundEmailHandler,
  InboundEmailMessage,
  NuxtFlareEmail,
  SendEmailBinding,
  SendEmailOptions,
  SendEmailResult,
} from "./types/email"

/**
 * Parses an email address label like "Support Team [support@myapp.com](mailto:support@myapp.com)"
 * into an EmailSenderIdentity.
 */
export function parseSenderIdentity(key: string, raw: string): EmailSenderIdentity {
  const trimmed = raw.trim()
  const match = trimmed.match(/^(?:(?:"?([^"]*)"?\s)?<([^>]+)>|([^<>\s]+))$/)
  if (match) {
    const name = match[1]?.trim()
    const address = (match[2] || match[3] || trimmed).trim()
    return {
      key,
      address,
      name: name || undefined,
      label: trimmed,
    }
  }
  return {
    key,
    address: trimmed,
    label: trimmed,
  }
}

/**
 * Universal composable to access configured sender identities / inboxes. Available in Vue
 * components, pages, composables, and Nitro server handlers.
 */
export function useEmailSenders(): {
  senders: EmailSenderIdentity[]
  defaultSender: EmailSenderIdentity | null
  getSender: (keyOrAddress: string) => EmailSenderIdentity | undefined
} {
  const procEnv = (globalThis as any).process?.env || {}
  const publicConfig =
    (globalThis as any).__NUXT_RUNTIME_CONFIG__?.public?.flare?.email?.senders ||
    (globalThis as any).__flare_senders__

  if (Array.isArray(publicConfig) && publicConfig.length > 0) {
    return {
      senders: publicConfig,
      defaultSender:
        publicConfig.find((s: EmailSenderIdentity) => s.key === "default") ||
        publicConfig[0] ||
        null,
      getSender: (target: string) => {
        const lower = target.toLowerCase()
        return publicConfig.find(
          (s: EmailSenderIdentity) =>
            s.key.toLowerCase() === lower || s.address.toLowerCase() === lower,
        )
      },
    }
  }

  let rawSenders: Record<string, string> = {}
  if (procEnv.FLARE_EMAIL_SENDERS) {
    try {
      rawSenders = JSON.parse(procEnv.FLARE_EMAIL_SENDERS)
    } catch {}
  } else if (procEnv.FLARE_EMAIL_FROM) {
    rawSenders = { default: procEnv.FLARE_EMAIL_FROM }
  }

  const senders: EmailSenderIdentity[] = Object.entries(rawSenders).map(([key, val]) =>
    parseSenderIdentity(key, val),
  )

  const defaultSender = senders.find((s) => s.key === "default") || senders[0] || null

  const getSender = (target: string) => {
    const lower = target.toLowerCase()
    return senders.find((s) => s.key.toLowerCase() === lower || s.address.toLowerCase() === lower)
  }

  return {
    senders,
    defaultSender,
    getSender,
  }
}

/**
 * Accesses the raw Cloudflare `send_email` Workers binding from the active environment.
 *
 * @param bindingName Optional Cloudflare binding name (defaults to "EMAIL")
 * @param event Optional event context
 */
export function getEmailBinding(bindingName?: string, event?: CFEvent): SendEmailBinding {
  const resolvedBinding = resolveRuntimeBinding("email", bindingName, "EMAIL")
  const env = getCloudflareEnv(event)
  const binding = env[resolvedBinding]

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare send_email binding "${resolvedBinding}" was not found. ` +
        `Ensure email: true is configured in your nuxt.config.ts.`,
    )
  }

  return binding as SendEmailBinding
}

/** Builds an RFC 2822 compliant MIME message string. */
export function buildMimeMessage(options: {
  from: string
  to: string | string[]
  subject: string
  text?: string
  html?: string
  cc?: string | string[]
  bcc?: string | string[]
  replyTo?: string
  headers?: Record<string, string>
  messageId?: string
}): string {
  const toStr = Array.isArray(options.to) ? options.to.join(", ") : options.to
  // Fix #10: Use crypto.randomUUID() for Message-ID — Math.random() can collide under concurrency
  const messageId = options.messageId || `<${crypto.randomUUID()}@flare>`
  const date = new Date().toUTCString()

  const headers: string[] = [
    `From: ${options.from}`,
    `To: ${toStr}`,
    `Subject: ${options.subject}`,
    `Date: ${date}`,
    `Message-ID: ${messageId}`,
    `MIME-Version: 1.0`,
  ]

  if (options.cc) {
    headers.push(`Cc: ${Array.isArray(options.cc) ? options.cc.join(", ") : options.cc}`)
  }
  if (options.bcc) {
    headers.push(`Bcc: ${Array.isArray(options.bcc) ? options.bcc.join(", ") : options.bcc}`)
  }
  if (options.replyTo) {
    headers.push(`Reply-To: ${options.replyTo}`)
  }
  if (options.headers) {
    for (const [k, v] of Object.entries(options.headers)) {
      headers.push(`${k}: ${v}`)
    }
  }

  if (options.html && options.text) {
    // Fix #10: Use crypto.randomUUID() for MIME boundary — Math.random() can collide
    const boundary = `_flare_${crypto.randomUUID().replace(/-/g, "")}`
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`)

    const body = [
      `--${boundary}`,
      `Content-Type: text/plain; charset=UTF-8`,
      `Content-Transfer-Encoding: 7bit`,
      ``,
      options.text,
      ``,
      `--${boundary}`,
      `Content-Type: text/html; charset=UTF-8`,
      `Content-Transfer-Encoding: 7bit`,
      ``,
      options.html,
      ``,
      `--${boundary}--`,
    ].join("\r\n")

    return `${headers.join("\r\n")}\r\n\r\n${body}`
  } else if (options.html) {
    headers.push(`Content-Type: text/html; charset=UTF-8`)
    headers.push(`Content-Transfer-Encoding: 7bit`)
    return `${headers.join("\r\n")}\r\n\r\n${options.html}`
  } else {
    headers.push(`Content-Type: text/plain; charset=UTF-8`)
    headers.push(`Content-Transfer-Encoding: 7bit`)
    return `${headers.join("\r\n")}\r\n\r\n${options.text || ""}`
  }
}

/**
 * Extracts a clean email address from a string like "Display Name
 * [user@example.com](mailto:user@example.com)"
 */
function extractEmailAddress(raw: string): string {
  const match = raw.match(/<([^>]+)>/)
  return match ? match[1]!.trim() : raw.trim()
}

/** Logs an email in local development with a clean terminal box. */
function logDevMailbox(
  from: string,
  to: string | string[],
  subject: string,
  text?: string,
  html?: string,
  messageId?: string,
): void {
  const toDisplay = Array.isArray(to) ? to.join(", ") : to
  const bar = "─".repeat(60)

  console.log(`\n┌─ 📧 [flare:email] Local Mailbox Intercept ${bar.slice(38)}┐`)
  console.log(`│ ID:      ${messageId || "n/a"}`)
  console.log(`│ From:    ${from}`)
  console.log(`│ To:      ${toDisplay}`)
  console.log(`│ Subject: ${subject}`)
  console.log(`├${bar}┤`)

  const content = text || html?.replace(/<[^>]+>/g, " ").trim() || "(empty message)"
  const lines = content.split("\n")
  for (const line of lines.slice(0, 15)) {
    console.log(`│ ${line.slice(0, 58)}`)
  }
  if (lines.length > 15) {
    console.log(`│ ... (${lines.length - 15} more lines)`)
  }

  console.log(`└${bar}┘\n`)
}

/**
 * Sends a transactional email using Cloudflare's native `send_email` Workers binding in production,
 * or intercepts and displays the email in the terminal console during local development.
 *
 * @param options Email details (to, from, subject, text, html, etc.)
 * @param event Optional event context
 */
export async function sendEmail(
  options: SendEmailOptions,
  event?: CFEvent,
): Promise<SendEmailResult> {
  const resolvedBinding = resolveRuntimeBinding("email", options.binding, "EMAIL")
  const procEnv = (globalThis as any).process?.env || {}

  // Parse sender presets map if configured (e.g. { default: "...", support: "..." })
  let senderPresets: Record<string, string> = {}
  if (procEnv.FLARE_EMAIL_SENDERS) {
    try {
      senderPresets = JSON.parse(procEnv.FLARE_EMAIL_SENDERS)
    } catch {}
  }

  // Resolve 'from' address: options.from can be a preset key ('support'), custom email, or fallback
  let rawFrom = options.from
  if (rawFrom && senderPresets[rawFrom]) {
    rawFrom = senderPresets[rawFrom]
  }
  const from: string =
    rawFrom ||
    senderPresets.default ||
    procEnv.FLARE_EMAIL_FROM ||
    procEnv.EMAIL_FROM ||
    "noreply@flare.local"

  if (!options.to || (Array.isArray(options.to) && options.to.length === 0)) {
    throw new Error("[flare:email] Recipient address 'to' is required.")
  }
  if (!options.subject) {
    throw new Error("[flare:email] Email 'subject' is required.")
  }

  // Fix #10: Use crypto.randomUUID() for message ID uniqueness
  const messageId = `<${crypto.randomUUID()}@flare>`
  const env = getCloudflareEnv(event)
  const binding = env[resolvedBinding]

  // Fix #11: Use import.meta.dev (a build-time constant from Nitro) instead of NODE_ENV.
  // On Cloudflare Workers NODE_ENV is unset, so `undefined !== "production"` is always true —
  // that would permanently route all production sends into the dev-mailbox intercept.
  // import.meta.dev is replaced with `false` at build time in production builds.
  const isDev =
    (import.meta.dev || procEnv.NODE_ENV === "test") &&
    (!binding || typeof binding.send !== "function")

  // 1. Local Development Intercept (Zero external dependencies)
  if (isDev) {
    logDevMailbox(from, options.to, options.subject, options.text, options.html, messageId)
    const devMailboxArr = ((globalThis as any).__flare_dev_mailbox__ ||= []) as any[]
    devMailboxArr.unshift({
      id: messageId,
      to: options.to,
      from,
      subject: options.subject,
      html: options.html || "",
      text: options.text || "",
      timestamp: Date.now(),
      headers: options.headers,
    })
    if (devMailboxArr.length > 100) {
      devMailboxArr.pop()
    }
    return {
      success: true,
      id: messageId,
      message: "Intercepted by local development mailbox",
    }
  }

  // 2. Production Cloudflare Workers Native Delivery
  if (!binding || typeof binding.send !== "function") {
    throw new Error(
      `[flare:email] Cloudflare send_email binding "${resolvedBinding}" is not available. ` +
        `Make sure email: true is enabled and deployed to Cloudflare Workers.`,
    )
  }

  const cleanFrom = extractEmailAddress(from)
  // Build the envelope recipients from `to` plus `bcc`. Bcc recipients only receive delivery
  // when listed in the envelope (RCPT TO); the MIME Bcc header alone does not route the message.
  // Cloudflare's send_email binding accepts a string[] for the `to` envelope field.
  const toArr = Array.isArray(options.to) ? options.to : [options.to]
  const bccArr = options.bcc ? (Array.isArray(options.bcc) ? options.bcc : [options.bcc]) : []
  const cleanTo = [...toArr, ...bccArr]
    .map((addr) => extractEmailAddress(String(addr)))
    .filter(Boolean)

  const rawMime = buildMimeMessage({
    ...options,
    from,
    messageId,
  })

  try {
    const EmailMessageClass = (globalThis as any).EmailMessage
    if (typeof EmailMessageClass === "function") {
      const msg = new EmailMessageClass(cleanFrom, cleanTo, rawMime)
      await binding.send(msg)
    } else {
      await binding.send({
        from: cleanFrom,
        to: cleanTo,
        raw: rawMime,
      })
    }

    return {
      success: true,
      id: messageId,
    }
  } catch (err: any) {
    throw new Error(`[flare:email] Failed to send email via Cloudflare: ${err?.message || err}`)
  }
}

/** Creates a typed email client connected to Cloudflare `send_email`. */
export function createEmail(bindingName?: string, event?: CFEvent): NuxtFlareEmail {
  const resolvedBinding = resolveRuntimeBinding("email", bindingName, "EMAIL")

  return {
    send: (opts: SendEmailOptions) =>
      sendEmail({ ...opts, binding: opts.binding || resolvedBinding }, event),
    raw: (bName?: string) => getEmailBinding(bName || resolvedBinding, event),
  }
}

/** Access a typed Cloudflare email client. */
export const useEmail: (bindingName?: string, event?: CFEvent) => NuxtFlareEmail = createEmail

/** Auto-imported `email` instance for sending transactional emails. */
export const email: NuxtFlareEmail = createEmail()
