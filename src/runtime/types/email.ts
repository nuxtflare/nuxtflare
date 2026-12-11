import type { CFEvent } from "./index"

/** Parsed sender identity for UI selection, multi-inbox routing, and reply formatting. */
export interface EmailSenderIdentity {
  /** Identifier key (e.g. 'default', 'support', 'billing', 'alerts') */
  key: string

  /** Clean email address (e.g. 'support@myapp.com') */
  address: string

  /** Display name if present (e.g. 'Support Team') */
  name?: string

  /** Full RFC formatted label (e.g. 'Support Team [support@myapp.com](mailto:support@myapp.com)') */
  label: string
}

/** Options for sending transactional emails via Cloudflare send_email or dev interceptor. */
export interface SendEmailOptions {
  /** Recipient email address or array of recipient addresses. */
  to: string | string[]

  /**
   * Sender email address (e.g. 'noreply@myapp.com' or 'MyApp
   * [noreply@myapp.com](mailto:noreply@myapp.com)'). If omitted, falls back to `FLARE_EMAIL_FROM`
   * or the configured site email.
   */
  from?: string

  /** Email subject line. */
  subject: string

  /** Plain-text version of the email body. */
  text?: string

  /** HTML formatted version of the email body. */
  html?: string

  /** Carbon copy recipient(s). */
  cc?: string | string[]

  /** Blind carbon copy recipient(s). */
  bcc?: string | string[]

  /** Reply-To email address. */
  replyTo?: string

  /** Custom RFC 2822 email headers. */
  headers?: Record<string, string>

  /** Optional Cloudflare send_email binding name override (defaults to 'EMAIL'). */
  binding?: string

  /** Optional event context for resolving Cloudflare worker environment. */
  event?: CFEvent
}

/** Result returned by `sendEmail()`. */
export interface SendEmailResult {
  /** Whether the email was sent or accepted by the dev mailbox interceptor. */
  success: boolean

  /** Generated unique message identifier (Message-ID). */
  id: string

  /** Optional status or diagnostic message. */
  message?: string
}

/** Raw Cloudflare SendEmail binding interface available in the Worker environment. */
export interface SendEmailBinding {
  /** Sends an EmailMessage through Cloudflare's email delivery infrastructure. */
  send(message: unknown): Promise<void>
  [key: string]: unknown
}

/** Typed client interface for Cloudflare transactional email. */
export interface NuxtFlareEmail {
  /**
   * Send a transactional email. In dev mode, intercepts and formats output to the terminal console.
   * In production, sends via Cloudflare's native `send_email` Workers binding.
   */
  send(options: SendEmailOptions): Promise<SendEmailResult>

  /** Access the raw underlying Cloudflare `send_email` binding. */
  raw(bindingName?: string): SendEmailBinding
}

/** Inbound email message received by Cloudflare Email Workers. */
export interface InboundEmailMessage {
  /** The envelope sender address. */
  from: string

  /** The envelope recipient address. */
  to: string

  /** Email RFC 2822 headers. */
  headers: Headers

  /** Raw email body as a readable stream of bytes. */
  raw: ReadableStream<Uint8Array>

  /** Size of the raw email message in bytes. */
  rawSize: number

  /** Rejects the email message with a specified reason. */
  setReject(reason: string): void

  /** Forwards the email message to another recipient. */
  forward(rcptTo: string, headers?: Headers): Promise<void>

  /** Replies to the sender with a transactional email. */
  reply(options: SendEmailOptions): Promise<SendEmailResult>

  /** Reads the raw stream and returns the message body as a UTF-8 text string. */
  text(): Promise<string>

  /** Helper to parse a JSON body if the incoming email contains structured JSON. */
  json<T = unknown>(): Promise<T>
}

/** Context object passed to defineEmailHandler. */
export interface InboundEmailContext {
  /** The inbound email message. */
  message: InboundEmailMessage

  /** Forward the email message to another destination. */
  forward(rcptTo: string, headers?: Headers): Promise<void>

  /** Reply directly to the sender. */
  reply(options: SendEmailOptions): Promise<SendEmailResult>

  /** Reject the email with an error response to the sender's MTA. */
  reject(reason: string): void

  /** Cloudflare worker environment bindings. */
  env?: Record<string, unknown>

  /** Cloudflare worker execution context (e.g. waitUntil). */
  context?: unknown
}

/** Handler function for incoming Cloudflare emails. */
export type InboundEmailHandler = (event: InboundEmailContext) => Promise<void> | void
