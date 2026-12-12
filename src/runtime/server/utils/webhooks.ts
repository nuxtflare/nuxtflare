import { timingSafeEqualString } from "./crypto"

export interface WebhookDefinition {
  /** Event name (e.g. `"order.created"`). */
  event: string
  /** Maximum retry attempts when delivered via a queue. @default 5 */
  retries?: number
  /** Request timeout in milliseconds. @default 10000 */
  timeout?: number
  /** Custom signature header name. @default "X-Flare-Signature" */
  signatureHeader?: string
}

export interface WebhookDeliveryPayload<T = unknown> {
  id: string
  event: string
  timestamp: number
  data: T
  targetUrl: string
  secret: string
  timeout?: number
  signatureHeader?: string
  headers?: Record<string, string>
}

export interface WebhookDeliveryResult {
  id: string
  ok: boolean
  status: number
  durationMs: number
  error?: string
}

export interface WebhookQueueSender {
  send: (message: unknown) => Promise<void>
}

export interface EmitWebhookOptions {
  targetUrl: string
  secret: string
  /** Optional unique delivery ID (auto-generated if omitted). */
  id?: string
  /** Optional Cloudflare Queue binding to enqueue delivery for retries/DLQ. */
  queue?: WebhookQueueSender
  /** Request timeout in milliseconds (used on direct delivery). @default 10000 */
  timeout?: number
  /** Custom signature header name. @default "X-Flare-Signature" */
  signatureHeader?: string
  /** Additional HTTP headers to include on delivery. */
  headers?: Record<string, string>
}

export interface EmitWebhookResult {
  id: string
  queued: boolean
  delivered?: boolean
  status?: number
  error?: string
}

const DEFAULT_SIGNATURE_HEADER = "X-Flare-Signature"
const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_TOLERANCE_SEC = 300

async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data))
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

/** Declares an outbound webhook event configuration with typed defaults. */
export function defineWebhook(definition: WebhookDefinition): WebhookDefinition {
  return {
    retries: 5,
    timeout: DEFAULT_TIMEOUT_MS,
    signatureHeader: DEFAULT_SIGNATURE_HEADER,
    ...definition,
  }
}

/**
 * Signs a raw webhook payload string using HMAC-SHA256 with a Unix timestamp. Produces a header
 * value in the format `t=<unix>,v1=<hex>`.
 */
export async function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): Promise<{ header: string; timestamp: number; signature: string }> {
  const signature = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`)
  return {
    timestamp,
    signature,
    header: `t=${timestamp},v1=${signature}`,
  }
}

/**
 * Verifies an incoming `X-Flare-Signature` header (`t=<unix>,v1=<hex>`) using constant-time
 * comparison and timestamp replay protection.
 */
export async function verifyOutboundWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  options?: { toleranceSec?: number; nowSec?: number },
): Promise<boolean> {
  if (!signatureHeader || !secret) return false

  let timestampStr = ""
  let receivedSig = ""
  for (const part of signatureHeader.split(",")) {
    const [k, v] = part.trim().split("=")
    if (k === "t" && v) timestampStr = v
    if (k === "v1" && v) receivedSig = v
  }

  if (!timestampStr || !receivedSig) return false
  const timestamp = Number.parseInt(timestampStr, 10)
  if (!Number.isFinite(timestamp)) return false

  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000)
  const toleranceSec = options?.toleranceSec ?? DEFAULT_TOLERANCE_SEC
  if (Math.abs(nowSec - timestamp) > toleranceSec) return false

  const expectedSig = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`)
  return timingSafeEqualString(receivedSig, expectedSig)
}

/** Sends a signed HTTP POST webhook delivery with timeout handling. */
export async function deliverWebhook<T = unknown>(
  delivery: WebhookDeliveryPayload<T>,
  fetchImpl: typeof fetch = fetch,
): Promise<WebhookDeliveryResult> {
  const start = Date.now()
  const rawBody = JSON.stringify({
    id: delivery.id,
    event: delivery.event,
    timestamp: delivery.timestamp,
    data: delivery.data,
  })
  const signed = await signWebhookPayload(rawBody, delivery.secret, delivery.timestamp)
  const headerName = delivery.signatureHeader || DEFAULT_SIGNATURE_HEADER
  const timeoutMs = delivery.timeout ?? DEFAULT_TIMEOUT_MS

  try {
    const res = await fetchImpl(delivery.targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Flare-Event": delivery.event,
        "X-Flare-Delivery": delivery.id,
        [headerName]: signed.header,
        ...delivery.headers,
      },
      body: rawBody,
      signal: AbortSignal.timeout(timeoutMs),
    })

    return {
      id: delivery.id,
      ok: res.ok,
      status: res.status,
      durationMs: Date.now() - start,
      error: res.ok ? undefined : `Webhook endpoint returned HTTP ${res.status}`,
    }
  } catch (err: any) {
    return {
      id: delivery.id,
      ok: false,
      status: 0,
      durationMs: Date.now() - start,
      error: err?.message || String(err),
    }
  }
}

/**
 * Emits an outbound webhook event. If `options.queue` is provided, the signed delivery envelope is
 * enqueued onto Cloudflare Queues for retries/DLQ; otherwise it is delivered directly via `fetch`.
 */
export async function emitWebhook<T = unknown>(
  eventName: string,
  data: T,
  options: EmitWebhookOptions,
): Promise<EmitWebhookResult> {
  const id = options.id || `wh_${crypto.randomUUID()}`
  const timestamp = Math.floor(Date.now() / 1000)

  const payload: WebhookDeliveryPayload<T> = {
    id,
    event: eventName,
    timestamp,
    data,
    targetUrl: options.targetUrl,
    secret: options.secret,
    timeout: options.timeout,
    signatureHeader: options.signatureHeader,
    headers: options.headers,
  }

  if (options.queue) {
    await options.queue.send({
      type: "flare:webhook",
      delivery: payload,
    })
    return { id, queued: true }
  }

  const result = await deliverWebhook(payload)
  return {
    id,
    queued: false,
    delivered: result.ok,
    status: result.status,
    error: result.error,
  }
}
