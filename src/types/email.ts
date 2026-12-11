export interface EmailInboundOptions {
  /**
   * Whether Cloudflare Inbound Email handling is enabled.
   *
   * @default true
   */
  enabled?: boolean

  /**
   * Custom directory or file path for email handlers (defaults to auto-discovering server/email.ts,
   * server/email/*.ts).
   */
  dir?: string
}

export interface EmailOptions {
  /**
   * Default sender address or map of named sender presets.
   *
   * @example
   *   // Single default address:
   *   from: "MyApp <noreply@myapp.com>"
   *
   *   // Map of named presets:
   *   from: {
   *   default: "MyApp <noreply@myapp.com>",
   *   support: "Support Team <support@myapp.com>",
   *   billing: "Acme Invoicing <billing@myapp.com>",
   *   }
   */
  from?: string | Record<string, string>

  /**
   * Cloudflare send_email binding name override.
   *
   * @default "EMAIL"
   */
  binding?: string

  /**
   * Cloudflare Inbound Email configuration. When enabled, routes incoming emails to your
   * server/email handler.
   */
  inbound?: boolean | EmailInboundOptions
}

export type EmailTemplateName =
  | "welcome"
  | "magic-link"
  | "otp"
  | "order-confirmation"
  | "invite"
  | "notification"
  | string

export interface MailTemplateOptions {
  brandColor?: string
  logoUrl?: string
  companyName?: string
  supportEmail?: string
}

export interface MailPresetOptions {
  from?: string
  replyTo?: string
  branding?: MailTemplateOptions
}

export interface EmailTemplateResult {
  subject?: string
  html: string
  text?: string
  from?: string
  replyTo?: string
  preset?: string
}

export type EmailTemplateHandler<T = any> = (
  data: T,
  branding?: MailTemplateOptions,
) => EmailTemplateResult | Promise<EmailTemplateResult>

export interface MailTrackingOptions {
  /**
   * Track email open events via an invisible 1x1 tracking pixel.
   *
   * @default false
   */
  opens?: boolean

  /**
   * Track link clicks by rewriting outgoing HTML links.
   *
   * @default false
   */
  clicks?: boolean

  /**
   * Base URL used for tracking links and pixels (e.g. "https://myapp.com"). Defaults to request
   * host or site URL.
   */
  baseUrl?: string
}

export type MailSuppressionReason = "bounce" | "complaint" | "unsubscribe" | "manual"
export type MailSuppressionType =
  | "hard_bounce"
  | "soft_bounce"
  | "spam_complaint"
  | "unsubscribe"
  | "manual"

export interface MailSuppressionRecord {
  id: string
  email: string
  reason: MailSuppressionReason
  type: MailSuppressionType
  source?: string
  metadata?: Record<string, any>
  createdAt: number
  updatedAt: number
}

export interface MailSuppressionOptions {
  /**
   * Automatically add emails to the suppression list upon hard bounce, spam complaints, or
   * unsubscribes.
   *
   * @default true
   */
  autoSuppress?: boolean

  /**
   * Enforce suppression checks prior to dispatching outgoing mail. Suppressed addresses are
   * automatically filtered out to protect sender domain reputation.
   *
   * @default true
   */
  enforce?: boolean

  /**
   * Number of consecutive soft bounces before an address is permanently suppressed.
   *
   * @default 3
   */
  softBounceThreshold?: number
}

export interface MailUnsubscribeOptions {
  /**
   * Automatically generate and inject RFC 2369 & RFC 8058 compliant `List-Unsubscribe` and
   * `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers.
   *
   * @default true
   */
  enabled?: boolean

  /** Custom unsubscribe URL or base path (e.g. "https://myapp.com/api/mail/unsubscribe"). */
  url?: string

  /** Mailto fallback address for List-Unsubscribe header (e.g. "unsubscribe@myapp.com"). */
  email?: string

  /**
   * Secret key used to sign HMAC tokens for unsubscribe links. Defaults to auth secret or session
   * secret.
   */
  secret?: string
}

export interface SendMailRequest {
  to: string | string[]
  from?: string
  /** Named preset from `defineMail({ presets: { ... } })` */
  preset?: string
  /** Per-send branding override (e.g. for multi-tenant emails) */
  branding?: MailTemplateOptions
  /** Email subject line. Optional when provided by a template. */
  subject?: string
  template?: EmailTemplateName
  data?: Record<string, any>
  html?: string
  text?: string
  /** Markdown body content. Automatically parsed into responsive, email-client-safe HTML. */
  markdown?: string
  replyTo?: string
  cc?: string | string[]
  bcc?: string | string[]
  headers?: Record<string, string>
  /** Queue this email for asynchronous background delivery via Cloudflare Queues. */
  queue?: boolean
  /** Enable open/click tracking for this specific message. */
  track?: boolean | { opens?: boolean; clicks?: boolean }
  /** Arbitrary metadata associated with this message for tracking, analytics, and webhooks. */
  metadata?: Record<string, any>
  /**
   * Enable or customize RFC 2369 / RFC 8058 List-Unsubscribe headers for this message. Set alse to
   * disable for transactional emails (e.g. OTP, password reset).
   */
  unsubscribe?: boolean | { url?: string; email?: string }
  /**
   * Whether to check the suppression list before sending. Set alse to bypass suppression checks for
   * critical security or transactional emails.
   *
   * @default true
   */
  suppression?: boolean
}

export interface MailResult {
  success: boolean
  messageId: string
  timestamp: number
  previewUrl?: string
  queued?: boolean
  /** Whether the send was skipped because all recipients are suppressed */
  suppressed?: boolean
  /** List of recipient addresses that were suppressed and excluded from delivery */
  suppressedRecipients?: string[]
}

export interface MailOptions {
  /** Default sender address (e.g. "My App [noreply@myapp.com](mailto:noreply@myapp.com)"). */
  from?: string

  /**
   * Delivery provider.
   *
   * - 'cloudflare': Cloudflare send_email binding (default)
   * - 'resend': Resend API
   * - 'postmark': Postmark API
   * - 'dev': In-memory dev mailbox intercept only
   *
   * @default "cloudflare"
   */
  provider?: "cloudflare" | "resend" | "postmark" | "dev"

  /** API Key for external providers (Resend, Postmark). */
  apiKey?: string

  /** Branding options applied to built-in email templates. */
  branding?: MailTemplateOptions

  /** Named sender & branding presets (e.g. `{ billing: { from: "billing@acme.com" } }`). */
  presets?: Record<string, MailPresetOptions>

  /**
   * Enable in-browser Dev Mailbox preview during local development.
   *
   * @default true
   */
  devMailbox?: boolean

  /**
   * Enable queue-backed background email delivery using Cloudflare Queues. When true, messages sent
   * with sendMail are enqueued and delivered asynchronously with automatic retries and exponential
   * backoff.
   *
   * @default false
   */
  queue?: boolean | string

  /** Configure open and click tracking. */
  tracking?: MailTrackingOptions

  /**
   * Email suppression list configuration for managing bounces, spam complaints, and unsubscribes.
   *
   * @default true
   */
  suppression?: boolean | MailSuppressionOptions

  /**
   * RFC 2369 & RFC 8058 compliant List-Unsubscribe and one-click unsubscribe configuration.
   *
   * @default true
   */
  unsubscribe?: boolean | MailUnsubscribeOptions
}
