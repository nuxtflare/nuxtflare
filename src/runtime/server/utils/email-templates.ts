import type {
  EmailTemplateHandler,
  EmailTemplateName,
  EmailTemplateResult,
  MailOptions,
  MailTemplateOptions,
} from "../../../types"

export type { EmailTemplateResult }

/**
 * Define mail configuration in `flare/mail/index.ts`.
 *
 * @example
 *   ;```ts [flare/mail/index.ts]
 *   export default defineMail({
 *   from: "Acme <noreply@acme.com>",
 *   branding: { companyName: "Acme", brandColor: "#10b981" },
 *   presets: {
 *   billing: { from: "Acme Billing <billing@acme.com>" },
 *   },
 *   })
 *   ```
 */
export function defineMail(opts: MailOptions = {}): MailOptions {
  return opts
}

// In-memory registry for user-defined custom templates
const customTemplates = new Map<string, EmailTemplateHandler>()

/**
 * Define or register a typed custom email template.
 *
 * - 1-arg form (for `flare/mail/templates/*.ts`): `export default defineEmailTemplate<Data>((data,
 *   branding) => ({ ... }))`
 * - 2-arg form (imperative): `defineEmailTemplate("invoice-ready", (data, branding) => ({ ... }))`
 */
export function defineEmailTemplate<T = Record<string, any>>(
  handler: EmailTemplateHandler<T>,
): EmailTemplateHandler<T>
export function defineEmailTemplate<T = Record<string, any>>(
  name: string,
  handler: EmailTemplateHandler<T>,
): void
export function defineEmailTemplate<T = Record<string, any>>(
  nameOrHandler: string | EmailTemplateHandler<T>,
  handler?: EmailTemplateHandler<T>,
): EmailTemplateHandler<T> | void {
  if (typeof nameOrHandler === "function") {
    return nameOrHandler
  }
  if (handler) {
    customTemplates.set(nameOrHandler, handler)
  }
}

/** Parses simple YAML-style frontmatter (`--- ... ---`) from `.md` / `.html` email templates. */
function parseEmailFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return { meta: {}, body: raw }

  const meta: Record<string, string> = {}
  for (const line of match[1]!.split(/\r?\n/)) {
    const idx = line.indexOf(":")
    if (idx === -1) continue
    const key = line.slice(0, idx).trim()
    let val = line.slice(idx + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    if (key) meta[key] = val
  }
  return { meta, body: match[2] || "" }
}

/** Interpolates `{{key}}` and `{{nested.key}}` placeholders from template data. */
function interpolateTemplateVars(
  template: string,
  data: Record<string, any> = {},
  escapeValues = false,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, path: string) => {
    const parts = path.split(".")
    let cur: any = data
    for (const part of parts) {
      if (cur == null || typeof cur !== "object") {
        cur = undefined
        break
      }
      cur = cur[part]
    }
    if (cur === undefined || cur === null) return ""
    return escapeValues ? escapeHtml(cur) : String(cur)
  })
}

/**
 * Registers a `.md` file-based email template (with optional frontmatter + `{{var}}`
 * interpolation).
 */
export function registerMarkdownTemplate(name: string, rawContent: string): void {
  const { meta, body } = parseEmailFrontmatter(rawContent)
  customTemplates.set(name, (data: Record<string, any> = {}, branding?: MailTemplateOptions) => {
    const subject = meta.subject ? interpolateTemplateVars(meta.subject, data, false) : undefined
    const interpolatedMd = interpolateTemplateVars(body, data, false)
    const rendered = renderMarkdownEmail(interpolatedMd, { title: subject, branding })
    return {
      subject,
      html: rendered.html,
      text: rendered.text,
      from: meta.from ? interpolateTemplateVars(meta.from, data, false) : undefined,
      replyTo: meta.replyTo ? interpolateTemplateVars(meta.replyTo, data, false) : undefined,
      preset: meta.preset,
    }
  })
}

/**
 * Registers a `.html` file-based email template (with optional frontmatter + `{{var}}`
 * interpolation).
 */
export function registerHtmlTemplate(name: string, rawContent: string): void {
  const { meta, body } = parseEmailFrontmatter(rawContent)
  customTemplates.set(name, (data: Record<string, any> = {}) => {
    const subject = meta.subject ? interpolateTemplateVars(meta.subject, data, false) : undefined
    const html = interpolateTemplateVars(body, data, true)
    const text = html
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
    return {
      subject,
      html,
      text,
      from: meta.from ? interpolateTemplateVars(meta.from, data, false) : undefined,
      replyTo: meta.replyTo ? interpolateTemplateVars(meta.replyTo, data, false) : undefined,
      preset: meta.preset,
    }
  })
}

/** Retrieve a registered custom email template by name. */
export function getEmailTemplate(name: string): EmailTemplateHandler | undefined {
  return customTemplates.get(name)
}

/** Escapes user-supplied data before inserting into HTML email templates. */
export function escapeHtml(str: unknown): string {
  if (str === null || str === undefined) return ""
  return String(str as any)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** Validates a URL to only allow http/https schemes (prevents javascript: XSS). */
export function sanitizeUrl(url: unknown): string {
  const s = String((url as any) || "").trim()
  if (/^https?:\/\//i.test(s)) return s
  return "#"
}

/** Common HTML email layout wrapper with inline styles compatible with Gmail, Apple Mail, Outlook. */
export function renderEmailLayout(options: {
  title: string
  content: string
  branding?: MailTemplateOptions
}): string {
  const brandColor = options.branding?.brandColor || "#0284c7"
  const companyName = options.branding?.companyName || "NuxtFlare"
  const logoUrl = options.branding?.logoUrl
  const supportEmail = options.branding?.supportEmail

  const safeLogoUrl = logoUrl ? sanitizeUrl(logoUrl) : null
  const logoHtml =
    safeLogoUrl && safeLogoUrl !== "#"
      ? `<img src="${safeLogoUrl}" alt="${escapeHtml(companyName)}" style="max-height: 38px; display: block; margin-bottom: 24px;" />`
      : `<h2 style="margin: 0 0 24px 0; font-size: 22px; font-weight: 700; color: #0f172a; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">${escapeHtml(companyName)}</h2>`

  const footerSupport = supportEmail
    ? `<p style="margin: 0; color: #94a3b8; font-size: 12px;">Questions? Contact us at <a href="mailto:${escapeHtml(supportEmail)}" style="color: ${brandColor}; text-decoration: none;">${escapeHtml(supportEmail)}</a></p>`
    : ""

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(options.title)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased;">
  <table width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #f8fafc; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="max-width: 560px; background-color: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
          <!-- Header -->
          <tr>
            <td style="padding: 36px 36px 12px 36px;">
              ${logoHtml}
            </td>
          </tr>
          <!-- Body Content -->
          <tr>
            <td style="padding: 0 36px 36px 36px; color: #334155; font-size: 15px; line-height: 24px;">
              ${options.content}
            </td>
          </tr>
        </table>
        <!-- Footer -->
        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="max-width: 560px; padding: 24px 0;">
          <tr>
            <td align="center" style="font-size: 12px; color: #94a3b8; line-height: 18px;">
              <p style="margin: 0 0 8px 0;">&copy; ${new Date().getFullYear()} ${escapeHtml(companyName)}. All rights reserved.</p>
              ${footerSupport}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

/** Renders a primary call-to-action button HTML. */
export function renderEmailButton(url: string, label: string, color = "#0284c7"): string {
  const safeUrl = sanitizeUrl(url)
  return `<table border="0" cellpadding="0" cellspacing="0" style="margin: 28px 0;">
  <tr>
    <td align="center" style="background-color: ${color}; border-radius: 8px;">
      <a href="${safeUrl}" target="_blank" style="display: inline-block; padding: 12px 28px; font-size: 15px; font-weight: 600; color: #ffffff; text-decoration: none; border-radius: 8px;">${escapeHtml(label)}</a>
    </td>
  </tr>
</table>`
}

/**
 * Lightweight, zero-dependency Markdown-to-Email renderer. Converts markdown into responsive,
 * inline-styled HTML compatible with major email clients.
 */
export function renderMarkdownEmail(
  markdown: string,
  options?: {
    title?: string
    branding?: MailTemplateOptions
  },
): { html: string; text: string } {
  const brandColor = options?.branding?.brandColor || "#0284c7"
  const rawText = markdown.trim()

  // Split into lines for block-level parsing
  const lines = rawText.split(/\r?\n/)
  const htmlBlocks: string[] = []
  let inCodeBlock = false
  let codeBlockContent: string[] = []
  let inList = false
  let listItems: string[] = []

  function flushList() {
    if (inList && listItems.length > 0) {
      htmlBlocks.push(
        `<ul style="margin: 0 0 16px 0; padding-left: 24px; color: #334155; font-size: 15px; line-height: 24px;">\n` +
          listItems.map((item) => `  <li style="margin-bottom: 6px;">${item}</li>`).join("\n") +
          `\n</ul>`,
      )
      inList = false
      listItems = []
    }
  }

  function inlineFormat(text: string): string {
    let result = escapeHtml(text)

    // Button syntax: [btn: Click Me](https://example.com) or [Button: Click Me](https://example.com)
    result = result.replace(/\[(?:btn|button):\s*([^\]]+)\]\(([^)]+)\)/gi, (_, label, url) => {
      return renderEmailButton(url, label, brandColor)
    })

    // Standard Links: [label](url)
    result = result.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => {
      return `<a href="${sanitizeUrl(url)}" target="_blank" style="color: ${brandColor}; text-decoration: underline; font-weight: 500;">${label}</a>`
    })

    // Bold + Italic: ***text***
    result = result.replace(
      /\*\*\*([^*]+)\*\*\*/g,
      `<strong style="font-weight: 700;"><em style="font-style: italic;">$1</em></strong>`,
    )
    // Bold: **text**
    result = result.replace(
      /\*\*([^*]+)\*\*/g,
      `<strong style="font-weight: 700; color: #0f172a;">$1</strong>`,
    )
    // Italic: *text* or _text_
    result = result.replace(
      /(?:^|\s)\*([^*]+)\*(?:\s|$)/g,
      ` <em style="font-style: italic; color: #475569;">$1</em> `,
    )
    result = result.replace(
      /(?:^|\s)_([^_]+)_(?:\s|$)/g,
      ` <em style="font-style: italic; color: #475569;">$1</em> `,
    )
    // Inline code: `code`
    result = result.replace(
      /`([^`]+)`/g,
      `<code style="background-color: #f1f5f9; padding: 2px 6px; border-radius: 4px; font-family: monospace; font-size: 13px; color: #0f172a;">$1</code>`,
    )

    return result
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const trimmed = line.trim()

    // Code blocks ```
    if (trimmed.startsWith("```")) {
      if (inCodeBlock) {
        // Close code block
        htmlBlocks.push(
          `<pre style="background-color: #f1f5f9; border-radius: 8px; padding: 16px; margin: 0 0 16px 0; overflow-x: auto; font-family: monospace; font-size: 13px; color: #0f172a; line-height: 20px;"><code>${escapeHtml(codeBlockContent.join("\n"))}</code></pre>`,
        )
        codeBlockContent = []
        inCodeBlock = false
      } else {
        flushList()
        inCodeBlock = true
      }
      continue
    }

    if (inCodeBlock) {
      codeBlockContent.push(line)
      continue
    }

    // Horizontal Rule
    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      flushList()
      htmlBlocks.push(`<hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />`)
      continue
    }

    // Headings
    if (trimmed.startsWith("# ")) {
      flushList()
      htmlBlocks.push(
        `<h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">${inlineFormat(trimmed.slice(2))}</h1>`,
      )
      continue
    }
    if (trimmed.startsWith("## ")) {
      flushList()
      htmlBlocks.push(
        `<h2 style="font-size: 18px; font-weight: 600; color: #0f172a; margin: 24px 0 12px 0;">${inlineFormat(trimmed.slice(3))}</h2>`,
      )
      continue
    }
    if (trimmed.startsWith("### ")) {
      flushList()
      htmlBlocks.push(
        `<h3 style="font-size: 16px; font-weight: 600; color: #0f172a; margin: 20px 0 8px 0;">${inlineFormat(trimmed.slice(4))}</h3>`,
      )
      continue
    }

    // Blockquotes
    if (trimmed.startsWith("> ")) {
      flushList()
      htmlBlocks.push(
        `<blockquote style="border-left: 3px solid ${brandColor}; margin: 16px 0; padding: 8px 16px; background-color: #f8fafc; color: #64748b; font-style: italic; border-radius: 0 8px 8px 0;">${inlineFormat(trimmed.slice(2))}</blockquote>`,
      )
      continue
    }

    // Unordered list items: - or *
    const listMatch = trimmed.match(/^[-*]\s+(.+)$/)
    if (listMatch) {
      inList = true
      listItems.push(inlineFormat(listMatch[1]!))
      continue
    }

    // Empty line
    if (trimmed === "") {
      flushList()
      continue
    }

    // Regular paragraph
    flushList()
    htmlBlocks.push(
      `<p style="margin: 0 0 16px 0; color: #334155; font-size: 15px; line-height: 24px;">${inlineFormat(trimmed)}</p>`,
    )
  }

  flushList()

  // Clean text generation by removing markdown markers
  const plainText = rawText
    .replace(/^#+\s+/gm, "")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")

  const title = options?.title || options?.branding?.companyName || "Email"
  const content = htmlBlocks.join("\n")

  return {
    html: renderEmailLayout({ title, content, branding: options?.branding }),
    text: plainText,
  }
}

/** Pre-built and custom transactional templates library. */
export async function renderEmailTemplate(
  templateName: EmailTemplateName,
  data: Record<string, any> = {},
  branding?: MailTemplateOptions,
): Promise<EmailTemplateResult> {
  // 1. Check custom registered templates first
  const customHandler = customTemplates.get(templateName)
  if (customHandler) {
    const result = await customHandler(data, branding)
    return {
      html: result.html,
      text: result.text || "",
      subject: result.subject,
      from: result.from,
      replyTo: result.replyTo,
      preset: result.preset,
    }
  }

  const brandColor = branding?.brandColor || "#0284c7"
  const companyName = branding?.companyName || "NuxtFlare"

  // 2. Built-in template collection
  switch (templateName) {
    case "welcome": {
      const rawName = data.name ? ` ${data.name}` : ""
      const safeName = data.name ? ` ${escapeHtml(data.name)}` : ""
      const rawActionUrl = data.actionUrl || data.url || "#"
      const actionUrl = sanitizeUrl(rawActionUrl)
      const actionText = data.actionText || "Get Started"
      const rawBody = data.body || `Welcome to ${companyName}! We are excited to have you on board.`
      const safeBody = escapeHtml(rawBody)

      const content = `
        <h1 style="font-size: 20px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">Welcome${safeName}!</h1>
        <p style="margin: 0 0 16px 0;">${safeBody}</p>
        ${renderEmailButton(actionUrl, actionText, brandColor)}
        <p style="color: #64748b; font-size: 14px; margin: 0;">If you have any questions, just reply directly to this email.</p>
      `
      const text = `Welcome${rawName}!\n\n${rawBody}\n\nGet started: ${rawActionUrl}\n\n© ${companyName}`
      return {
        subject: `Welcome to ${companyName}!`,
        html: renderEmailLayout({ title: `Welcome to ${companyName}`, content, branding }),
        text,
      }
    }

    case "magic-link": {
      const rawActionUrl = data.actionUrl || data.url || "#"
      const actionUrl = sanitizeUrl(rawActionUrl)
      const rawExpiresIn = data.expiresIn || "15 minutes"
      const expiresIn = escapeHtml(rawExpiresIn)

      const content = `
        <h1 style="font-size: 20px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">Sign in to ${escapeHtml(companyName)}</h1>
        <p style="margin: 0 0 16px 0;">Click the button below to securely sign in to your account. This link will expire in ${expiresIn}.</p>
        ${renderEmailButton(actionUrl, "Sign In to Your Account", brandColor)}
        <p style="font-size: 13px; color: #64748b; margin: 0 0 12px 0;">Or copy and paste this link into your browser:</p>
        <p style="font-size: 13px; color: ${brandColor}; word-break: break-all; margin: 0 0 24px 0;">${escapeHtml(actionUrl)}</p>
        <p style="font-size: 13px; color: #94a3b8; margin: 0;">If you did not request this login link, you can safely ignore this email.</p>
      `
      const text = `Sign in to ${companyName}\n\nClick the link below to sign in (expires in ${rawExpiresIn}):\n${rawActionUrl}\n\nIf you did not request this, you can safely ignore this email.`
      return {
        subject: `Sign in to ${companyName}`,
        html: renderEmailLayout({ title: `Sign in to ${companyName}`, content, branding }),
        text,
      }
    }

    case "otp":
    case "password-reset": {
      const rawCode = data.code || data.otp || ""
      const code = escapeHtml(rawCode)
      const rawActionUrl = data.actionUrl || data.url
      const actionUrl = rawActionUrl ? sanitizeUrl(rawActionUrl) : ""
      const rawExpiresIn = data.expiresIn || "10 minutes"
      const expiresIn = escapeHtml(rawExpiresIn)

      const codeBox = code
        ? `<div style="background-color: #f1f5f9; border-radius: 8px; padding: 18px 24px; text-align: center; margin: 24px 0;">
            <span style="font-size: 28px; font-weight: 800; letter-spacing: 6px; color: #0f172a; font-family: monospace;">${code}</span>
          </div>`
        : ""

      const button = actionUrl ? renderEmailButton(actionUrl, "Reset Password", brandColor) : ""

      const content = `
        <h1 style="font-size: 20px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">Verification Code</h1>
        <p style="margin: 0 0 16px 0;">Use the following code to complete your verification. It will expire in ${expiresIn}.</p>
        ${codeBox}
        ${button}
        <p style="font-size: 13px; color: #94a3b8; margin: 0;">If you did not initiate this request, please secure your account immediately.</p>
      `
      const text = `Verification Code: ${rawCode}\n\nExpires in ${rawExpiresIn}.\n\nIf you did not request this, please secure your account.`
      return {
        subject: `Verification Code: ${rawCode}`,
        html: renderEmailLayout({ title: "Verification Code", content, branding }),
        text,
      }
    }

    case "order-confirmation": {
      const rawOrderNumber = data.orderNumber || data.id || "N/A"
      const orderNumber = escapeHtml(rawOrderNumber)
      const items: Array<{ name: string; quantity: number; price: string }> = data.items || []
      const rawTotal = data.total || "$0.00"
      const total = escapeHtml(rawTotal)
      const rawActionUrl = data.actionUrl || data.url
      const actionUrl = rawActionUrl ? sanitizeUrl(rawActionUrl) : ""

      let itemsRows = ""
      for (const item of items) {
        itemsRows += `<tr>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #334155;">${escapeHtml(item.name)} <span style="color: #94a3b8;">x${escapeHtml(item.quantity)}</span></td>
          <td align="right" style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #0f172a; font-weight: 600;">${escapeHtml(item.price)}</td>
        </tr>`
      }

      const button = actionUrl ? renderEmailButton(actionUrl, "View Order Details", brandColor) : ""

      const content = `
        <h1 style="font-size: 20px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">Order Confirmed!</h1>
        <p style="margin: 0 0 20px 0;">Thank you for your order. We are processing it and will let you know once it ships.</p>
        <p style="font-size: 13px; color: #64748b; margin: 0 0 16px 0;">Order #: <strong>${orderNumber}</strong></p>
        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 16px;">
          ${itemsRows}
          <tr>
            <td style="padding: 14px 0 0 0; font-weight: 700; font-size: 16px; color: #0f172a;">Total</td>
            <td align="right" style="padding: 14px 0 0 0; font-weight: 700; font-size: 16px; color: #0f172a;">${total}</td>
          </tr>
        </table>
        ${button}
      `
      const text = `Order Confirmed: #${rawOrderNumber}\n\nTotal: ${rawTotal}\n\nThank you for your business!`
      return {
        subject: `Order #${rawOrderNumber} Confirmed`,
        html: renderEmailLayout({ title: `Order #${rawOrderNumber} Confirmed`, content, branding }),
        text,
      }
    }

    case "invite": {
      const rawInviterName = data.inviterName || "A teammate"
      const inviterName = escapeHtml(rawInviterName)
      const rawTeamName = data.teamName || companyName
      const teamName = escapeHtml(rawTeamName)
      const rawRole = data.role ? ` as a ${data.role}` : ""
      const role = data.role ? ` as a ${escapeHtml(data.role)}` : ""
      const rawActionUrl = data.actionUrl || data.url || "#"
      const actionUrl = sanitizeUrl(rawActionUrl)

      const content = `
        <h1 style="font-size: 20px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">You're invited!</h1>
        <p style="margin: 0 0 16px 0;">${inviterName} has invited you to join <strong>${teamName}</strong>${role}.</p>
        ${renderEmailButton(actionUrl, "Accept Invitation", brandColor)}
        <p style="font-size: 13px; color: #94a3b8; margin: 0;">If you were not expecting this invitation, you can ignore this email.</p>
      `
      const text = `${rawInviterName} invited you to join ${rawTeamName}${rawRole}.\n\nAccept: ${rawActionUrl}`
      return {
        subject: `${inviterName} invited you to join ${teamName}`,
        html: renderEmailLayout({ title: `Join ${rawTeamName}`, content, branding }),
        text,
      }
    }

    default: {
      const rawTitle = data.title || "Notification"
      const title = escapeHtml(rawTitle)
      const rawMessage = data.message || data.body || ""
      const message = escapeHtml(rawMessage)
      const rawActionUrl = data.actionUrl || data.url
      const actionUrl = rawActionUrl ? sanitizeUrl(rawActionUrl) : ""
      const rawActionText = data.actionText || "View Details"
      const actionText = escapeHtml(rawActionText)
      const button = actionUrl ? renderEmailButton(actionUrl, actionText, brandColor) : ""

      const content = `
        <h1 style="font-size: 20px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">${title}</h1>
        <p style="margin: 0 0 16px 0;">${message}</p>
        ${button}
      `
      const text = `${rawTitle}\n\n${rawMessage}\n\n${rawActionUrl ? `${rawActionText}: ${rawActionUrl}` : ""}`
      return {
        subject: rawTitle,
        html: renderEmailLayout({ title: rawTitle, content, branding }),
        text,
      }
    }
  }
}
