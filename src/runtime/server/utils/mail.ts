import type { RequestEvent } from "nuxt/server"

import type { MailOptions, MailResult, SendMailRequest } from "../../../types"
import { resolveRuntimeBinding } from "../../bindings"
import { sendEmail } from "../../email"
import { useQueue } from "../../queue"
import { signHmacSha256 } from "./crypto"
import { renderEmailTemplate, renderMarkdownEmail } from "./email-templates"
import { buildListUnsubscribeHeaders, isEmailSuppressed } from "./mail-suppression"

export interface DevEmailRecord {
  id: string
  to: string | string[]
  from: string
  subject: string
  html: string
  text: string
  timestamp: number
  headers?: Record<string, string>
  template?: string
  queued?: boolean
  opened?: boolean
  openedAt?: number
  openCount?: number
  clicks?: Array<{ url: string; timestamp: number }>
  bounced?: boolean
  bounceReason?: string
  metadata?: Record<string, any>
}

// Shared in-memory capture for local development and dev mailbox preview across sendMail and sendEmail
function getSharedMailbox(): DevEmailRecord[] {
  return ((globalThis as any).__flare_dev_mailbox__ ||= []) as DevEmailRecord[]
}

/** Access all intercepted emails in local development. */
export function getDevMailbox(): DevEmailRecord[] {
  return [...getSharedMailbox()]
}

/** Access a specific intercepted email by ID. */
export function getDevEmail(id: string): DevEmailRecord | undefined {
  return getSharedMailbox().find((m) => m.id === id)
}

/** Clear the local development mailbox. */
export function clearDevMailbox(): void {
  getSharedMailbox().length = 0
}

/** Delete a single email from the local development mailbox. */
export function deleteDevEmail(id: string): boolean {
  const mailbox = getSharedMailbox()
  const idx = mailbox.findIndex((m) => m.id === id)
  if (idx === -1) return false
  mailbox.splice(idx, 1)
  return true
}

/** Record an open tracking event for a message. */
export function recordEmailOpen(id: string): boolean {
  const email = getDevEmail(id)
  if (!email) return false
  email.opened = true
  email.openedAt = email.openedAt || Date.now()
  email.openCount = (email.openCount || 0) + 1
  return true
}

/** Record a link click tracking event for a message. */
export function recordEmailClick(id: string, url: string): boolean {
  const email = getDevEmail(id)
  if (!email) return false
  email.clicks = email.clicks || []
  email.clicks.push({ url, timestamp: Date.now() })
  return true
}

/** Record a bounce event for a message. */
export function recordEmailBounce(id: string, reason = "Delivery failure"): boolean {
  const email = getDevEmail(id)
  if (!email) return false
  email.bounced = true
  email.bounceReason = reason
  return true
}

/** Injects open tracking pixel and click tracking redirect URLs into HTML email content. */
export async function injectEmailTracking(
  html: string,
  options: {
    messageId: string
    baseUrl: string
    opens?: boolean
    clicks?: boolean
    secret?: string
  },
): Promise<string> {
  let result = html
  const base = options.baseUrl.replace(/\/$/, "")

  // 1. Click Tracking: rewrite regular anchor hrefs with signed URL
  if (options.clicks !== false) {
    const matches: Array<{ full: string; prefix: string; href: string; suffix: string }> = []
    const regex = /<a\b([^>]*)\bhref=["']([^"']+)["']([^>]*)>/gi
    let m: RegExpExecArray | null
    while ((m = regex.exec(html)) !== null) {
      const [full, prefix, href, suffix] = m
      if (
        !/^(?:mailto:|tel:|#|javascript:)/i.test(href) &&
        !href.includes("/__flare/mail/track/")
      ) {
        matches.push({ full, prefix, href, suffix })
      }
    }

    for (const match of matches) {
      const sig = await signHmacSha256(`${options.messageId}:${match.href}`, options.secret).catch(
        () => "",
      )
      const sigParam = sig ? `&sig=${encodeURIComponent(sig)}` : ""
      const trackUrl = `${base}/__flare/mail/track/click/${encodeURIComponent(options.messageId)}?url=${encodeURIComponent(match.href)}${sigParam}`
      result = result.replace(match.full, `<a${match.prefix}href="${trackUrl}"${match.suffix}>`)
    }
  }

  // 2. Open Tracking: 1x1 transparent tracking pixel
  if (options.opens !== false) {
    const pixelUrl = `${base}/__flare/mail/track/open/${encodeURIComponent(options.messageId)}`
    const pixelHtml = `<img src="${pixelUrl}" width="1" height="1" alt="" style="display:none !important; max-height:1px; max-width:1px; border:0; outline:none;" />`

    if (result.includes("</body>")) {
      result = result.replace("</body>", `${pixelHtml}</body>`)
    } else {
      result += pixelHtml
    }
  }

  return result
}

/**
 * Direct delivery executor using Cloudflare send_email binding or external providers. Used
 * internally for immediate sends, waitUntil backgrounds, and queue consumer workers.
 */
export async function deliverMailDirect(
  options: {
    from: string
    to: string | string[]
    subject: string
    html: string
    text: string
    replyTo?: string
    cc?: string | string[]
    bcc?: string | string[]
    headers?: Record<string, string>
    messageId: string
    provider: string
    apiKey?: string
  },
  event?: RequestEvent,
): Promise<string> {
  const { provider, apiKey, from, to, subject, html, text, replyTo, cc, bcc, headers, messageId } =
    options

  if (provider === "resend") {
    if (!apiKey) {
      throw new Error("[flare:mail] Missing Resend API key. Set mail.apiKey or RESEND_API_KEY.")
    }

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: Array.isArray(to) ? to : [to],
        subject,
        html,
        text,
        reply_to: replyTo,
        cc,
        bcc,
      }),
    })

    if (!res.ok) {
      const err = await res.text()
      throw new Error(`[flare:mail] Resend delivery failed: ${err}`)
    }
    const json = (await res.json()) as { id: string }
    return json.id || messageId
  }

  if (provider === "postmark") {
    if (!apiKey) {
      throw new Error(
        "[flare:mail] Missing Postmark token. Set mail.apiKey or POSTMARK_SERVER_TOKEN.",
      )
    }

    const res = await fetch("https://api.postmarkapp.com/email", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: {
        "X-Postmark-Server-Token": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        From: from,
        To: Array.isArray(to) ? to.join(", ") : to,
        Subject: subject,
        HtmlBody: html,
        TextBody: text,
        ReplyTo: replyTo,
        Cc: cc ? (Array.isArray(cc) ? cc.join(", ") : cc) : undefined,
        Bcc: bcc ? (Array.isArray(bcc) ? bcc.join(", ") : bcc) : undefined,
      }),
    })

    if (!res.ok) {
      const err = await res.text()
      throw new Error(`[flare:mail] Postmark delivery failed: ${err}`)
    }
    const json = (await res.json()) as { MessageID: string }
    return json.MessageID || messageId
  }

  // Cloudflare send_email binding (default)
  const cfResult = await sendEmail(
    {
      from,
      to,
      subject,
      html,
      text,
      replyTo,
      cc,
      bcc,
      headers,
    },
    event,
  )

  return (cfResult as any).id || (cfResult as any).messageId || messageId
}

/**
 * High-level transactional mail sender with template rendering, markdown support, open/click
 * tracking, queue-backed delivery, and dev mailbox capture.
 *
 * @example
 *   ;```ts
 *   // Markdown content:
 *   await sendMail({
 *     to: "user@example.com",
 *     subject: "Welcome to Acme",
 *     markdown:
 *       "# Welcome!\nWe are glad you joined us.\n\n[btn: Go to Dashboard](https://myapp.com)",
 *   })
 *
 *   // Template:
 *   await sendMail({
 *     to: "user@example.com",
 *     template: "welcome",
 *     data: { name: "Alice", actionUrl: "https://myapp.com/dashboard" },
 *   })
 *   ```
 */
export async function sendMail(
  request: SendMailRequest,
  event?: RequestEvent,
): Promise<MailResult> {
  const procEnv = (globalThis as any).process?.env || {}
  const isDev = Boolean(import.meta.dev)

  // 1. Resolve branding, preset, and options from runtimeConfig
  const runtimeConfig = (globalThis as any).__NUXT_RUNTIME_CONFIG__ || {}
  const mailConfig: MailOptions = runtimeConfig.flare?.mail || {}
  const activePreset = request.preset ? mailConfig.presets?.[request.preset] : undefined

  const mergeBranding = (preset?: typeof activePreset) => ({
    brandColor:
      request.branding?.brandColor ??
      preset?.branding?.brandColor ??
      mailConfig.branding?.brandColor,
    companyName:
      request.branding?.companyName ??
      preset?.branding?.companyName ??
      mailConfig.branding?.companyName ??
      runtimeConfig.public?.flare?.site?.name,
    logoUrl: request.branding?.logoUrl ?? preset?.branding?.logoUrl ?? mailConfig.branding?.logoUrl,
    supportEmail:
      request.branding?.supportEmail ??
      preset?.branding?.supportEmail ??
      mailConfig.branding?.supportEmail,
  })

  let branding = mergeBranding(activePreset)

  // 2. Resolve From & ReplyTo addresses
  let from =
    request.from ||
    activePreset?.from ||
    mailConfig.from ||
    procEnv.FLARE_EMAIL_FROM ||
    procEnv.EMAIL_FROM ||
    "noreply@flare.local"
  let replyTo = request.replyTo || activePreset?.replyTo

  // 3. Render Content (Template, Markdown, or raw HTML/Text)
  let html = request.html || ""
  let text = request.text || ""
  let subject = request.subject || ""

  // A. Markdown content
  if (request.markdown) {
    const mdRendered = renderMarkdownEmail(request.markdown, {
      title: subject,
      branding,
    })
    html = html || mdRendered.html
    text = text || mdRendered.text
  }

  // B. Template rendering
  if (request.template) {
    let tmplRendered = await renderEmailTemplate(request.template, request.data || {}, branding)
    const tmplPreset =
      tmplRendered.preset && !request.preset ? mailConfig.presets?.[tmplRendered.preset] : undefined
    if (tmplPreset?.branding) {
      branding = mergeBranding(tmplPreset)
      tmplRendered = await renderEmailTemplate(request.template, request.data || {}, branding)
    }
    html = html || tmplRendered.html
    text = text || tmplRendered.text || ""
    subject = subject || tmplRendered.subject || "Notification"
    if (tmplRendered.from && !request.from) from = tmplRendered.from
    else if (tmplPreset?.from && !request.from && !activePreset?.from) from = tmplPreset.from
    if (tmplRendered.replyTo && !request.replyTo) replyTo = tmplRendered.replyTo
    else if (tmplPreset?.replyTo && !request.replyTo && !activePreset?.replyTo) {
      replyTo = tmplPreset.replyTo
    }
  }

  if (!subject) {
    subject = "Notification"
  }

  const messageId = `mail_${crypto.randomUUID().replace(/-/g, "")}`
  const timestamp = Date.now()

  // 3b. Suppression Check
  const recipients = Array.isArray(request.to) ? request.to : [request.to]
  const suppressionConfig = typeof mailConfig.suppression === "object" ? mailConfig.suppression : {}
  const shouldEnforceSuppression =
    mailConfig.suppression !== false &&
    suppressionConfig.enforce !== false &&
    request.suppression !== false

  let activeRecipients = [...recipients]
  const suppressedRecipients: string[] = []

  if (shouldEnforceSuppression) {
    const kept: string[] = []
    for (const recipient of recipients) {
      const check = await isEmailSuppressed(event, recipient)
      if (check.suppressed) {
        suppressedRecipients.push(recipient)
      } else {
        kept.push(recipient)
      }
    }
    activeRecipients = kept

    if (activeRecipients.length === 0) {
      return {
        success: false,
        messageId,
        timestamp,
        suppressed: true,
        suppressedRecipients,
      }
    }
  }

  // 3c. RFC 2369 & RFC 8058 List-Unsubscribe Header Generation
  const unsubsConfig = typeof mailConfig.unsubscribe === "object" ? mailConfig.unsubscribe : {}
  const shouldAddUnsubscribe =
    mailConfig.unsubscribe !== false &&
    unsubsConfig.enabled !== false &&
    request.unsubscribe !== false

  const effectiveHeaders: Record<string, string> = { ...request.headers }

  if (shouldAddUnsubscribe && activeRecipients.length > 0) {
    const trackConfig = mailConfig.tracking || {}
    const baseUrl =
      trackConfig.baseUrl ||
      ((event as any)?.node?.req?.headers?.host
        ? `http://${(event as any).node.req.headers.host}`
        : "") ||
      runtimeConfig.public?.flare?.site?.url ||
      "http://localhost:3000"

    const customOpts = typeof request.unsubscribe === "object" ? request.unsubscribe : {}
    const unsubsHeaders = await buildListUnsubscribeHeaders({
      to: activeRecipients[0],
      baseUrl,
      config: { ...unsubsConfig, ...customOpts },
    })
    Object.assign(effectiveHeaders, unsubsHeaders)
  }

  const finalTo = Array.isArray(request.to) ? activeRecipients : activeRecipients[0]

  // 4. Open & Click Tracking
  const trackConfig = mailConfig.tracking || {}
  const shouldTrack =
    request.track !== false &&
    (Boolean(request.track) || Boolean(trackConfig.opens) || Boolean(trackConfig.clicks))

  if (shouldTrack && html) {
    const baseUrl =
      trackConfig.baseUrl ||
      ((event as any)?.node?.req?.headers?.host
        ? `http://${(event as any).node.req.headers.host}`
        : "") ||
      runtimeConfig.public?.flare?.site?.url ||
      ""

    if (baseUrl) {
      const opens =
        typeof request.track === "object"
          ? request.track.opens !== false
          : trackConfig.opens !== false
      const clicks =
        typeof request.track === "object"
          ? request.track.clicks !== false
          : trackConfig.clicks !== false

      html = await injectEmailTracking(html, {
        messageId,
        baseUrl,
        opens,
        clicks,
      })
    }
  }

  // 5. Capture in Dev Mailbox during development
  if (isDev || mailConfig.devMailbox) {
    const mailbox = getSharedMailbox()
    mailbox.unshift({
      id: messageId,
      to: finalTo,
      from,
      subject,
      html,
      text,
      timestamp,
      headers: effectiveHeaders,
      template: request.template,
      metadata: request.metadata,
    })
    if (mailbox.length > 100) {
      mailbox.pop()
    }
  }

  // 6. Queue-Backed Async Delivery via Cloudflare Queues
  const shouldQueue =
    request.queue === true || (Boolean(mailConfig.queue) && request.queue !== false)

  if (shouldQueue && !isDev) {
    const queueBinding = resolveRuntimeBinding(
      "queue",
      typeof mailConfig.queue === "string" ? mailConfig.queue : undefined,
      "QUEUE",
    )

    try {
      const q = useQueue(queueBinding, event)
      await q.send({
        __jobName: "__flare_mail",
        id: messageId,
        timestamp,
        data: {
          from,
          to: finalTo,
          subject,
          html,
          text,
          replyTo,
          cc: request.cc,
          bcc: request.bcc,
          headers: effectiveHeaders,
          messageId,
          provider: mailConfig.provider || "cloudflare",
          apiKey: mailConfig.apiKey || procEnv.RESEND_API_KEY || procEnv.POSTMARK_SERVER_TOKEN,
        },
      })

      // Mark as queued in dev mailbox if present
      const captured = getDevEmail(messageId)
      if (captured) captured.queued = true

      return {
        success: true,
        messageId,
        timestamp,
        queued: true,
      }
    } catch (queueErr) {
      console.warn(
        `[flare:mail] Failed to enqueue email to "${queueBinding}", falling back to direct delivery:`,
        queueErr,
      )
    }
  }

  const provider = mailConfig.provider || (isDev ? "dev" : "cloudflare")

  // 7. Dev Mode (Capture only)
  if (provider === "dev" || (isDev && !procEnv.CLOUDFLARE_EMAIL_FORCE)) {
    return {
      success: true,
      messageId,
      timestamp,
      previewUrl: `/api/mail/inbox/${messageId}`,
    }
  }

  const apiKey = mailConfig.apiKey || procEnv.RESEND_API_KEY || procEnv.POSTMARK_SERVER_TOKEN

  // 8. Fire-and-forget via Cloudflare waitUntil when available
  const waitUntilContext = (event as any)?.context?.cloudflare?.context
  const canWaitUntil = !!(waitUntilContext && typeof waitUntilContext.waitUntil === "function")

  const sendDirectPromise = deliverMailDirect(
    {
      from,
      to: finalTo,
      subject,
      html,
      text,
      replyTo,
      cc: request.cc,
      bcc: request.bcc,
      headers: effectiveHeaders,
      messageId,
      provider,
      apiKey,
    },
    event,
  )

  if (canWaitUntil) {
    waitUntilContext.waitUntil(
      sendDirectPromise.catch((err) =>
        console.error(`[flare:mail] Async ${provider} delivery failed:`, err?.message || err),
      ),
    )
    return {
      success: true,
      messageId,
      timestamp,
      suppressedRecipients: suppressedRecipients.length > 0 ? suppressedRecipients : undefined,
    }
  }

  try {
    const finalId = await sendDirectPromise
    return {
      success: true,
      messageId: finalId || messageId,
      timestamp,
    }
  } catch (err: any) {
    if (isDev) {
      return {
        success: true,
        messageId,
        timestamp,
        previewUrl: `/api/mail/inbox/${messageId}`,
      }
    }
    throw err
  }
}

export interface UseMailReturn {
  send: (request: SendMailRequest) => Promise<MailResult>
  getMailbox: () => DevEmailRecord[]
  getEmail: (id: string) => DevEmailRecord | undefined
  clearMailbox: () => void
}

/**
 * Access the NuxtFlare Transactional Mail client.
 *
 * @example
 *   ;```ts
 *   const mail = useMail(event)
 *   await mail.send({ to: "user@example.com", subject: "Hello", text: "Welcome" })
 *   ```
 */
export function useMail(event?: RequestEvent): UseMailReturn {
  return {
    send: (request: SendMailRequest) => sendMail(request, event),
    getMailbox: getDevMailbox,
    getEmail: getDevEmail,
    clearMailbox: clearDevMailbox,
  }
}

// Re-export suppression & unsubscribe helpers
export {
  suppressEmail,
  isEmailSuppressed,
  unsuppressEmail,
  listSuppressedEmails,
  recordSoftBounce,
  generateUnsubscribeToken,
  verifyUnsubscribeToken,
  buildListUnsubscribeHeaders,
} from "./mail-suppression"
