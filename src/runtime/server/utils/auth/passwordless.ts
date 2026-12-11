import { getRequestURL, createError, type RequestEvent } from "nuxt/server"

import { sendEmail } from "../../../email"
import { getKVBinding } from "../../../kv"
import { getNuxtFlareConfig } from "../config"
import { escapeHtml, sanitizeUrl } from "../email-templates"
import { assertRateLimit } from "../ratelimit"
import { hashSessionToken } from "./session"
import { timingSafeEqualString } from "./totp"

export interface SendOTPOptions {
  ttl?: number
}

export interface OTPRecord {
  codeHash: string
  attempts: number
  expiresAt: number
}

export interface SendOTPResult {
  sent: boolean
  expiresAt: number
  error?: string
}

export interface VerifyOTPResult {
  valid: boolean
  reason?: "expired" | "too_many_attempts" | "invalid_code"
  attemptsRemaining?: number
}

export interface SendMagicLinkResult {
  sent: boolean
  expiresAt: number
  error?: string
}

export interface VerifyMagicLinkResult {
  valid: boolean
  email?: string
}

/**
 * Sends a one-time password (OTP) verification code to the specified email address.
 *
 * @example
 *   ;```ts
 *   const result = await sendOTPCode(event, "user@example.com")
 *   if (result.sent) {
 *     console.log("OTP code sent successfully, expires at", result.expiresAt)
 *   }
 *   ```
 */
export async function sendOtpCode(
  event: RequestEvent,
  email: string,
  options: SendOTPOptions = {},
): Promise<SendOTPResult> {
  const cleanEmail = email.trim().toLowerCase()

  // Rate limit: max 5 send requests per 10 minutes per email
  await assertRateLimit(event, {
    key: `auth:otp:send:${cleanEmail}`,
    max: 5,
    window: "10m",
    message: "Too many verification code requests. Please wait before requesting another.",
  }).catch((err: any) => {
    if (err?.statusCode === 429) throw err
  })

  // Cryptographically secure 6-digit OTP code using rejection sampling to eliminate modulo bias
  const buf = new Uint32Array(1)
  const maxRange = 900000
  const limit = Math.floor(0xffffffff / maxRange) * maxRange
  do {
    crypto.getRandomValues(buf)
  } while (buf[0]! >= limit)
  const code = (100000 + (buf[0]! % maxRange)).toString()
  const codeHash = await hashSessionToken(code)

  const authConfig = getNuxtFlareConfig(event).auth
  const otpCfg =
    typeof authConfig.passwordless?.otp === "object" ? authConfig.passwordless.otp : undefined
  const ttl = options.ttl || otpCfg?.ttl || 300 // 5 minutes default
  const expiresAt = Date.now() + ttl * 1000

  // 1. Store in KV with native auto-expiring TTL
  try {
    const kv = getKVBinding("KV", event)
    const record: OTPRecord = {
      codeHash,
      attempts: 0,
      expiresAt,
    }
    await kv.put(`otp:${cleanEmail}`, JSON.stringify(record), {
      expirationTtl: ttl,
    })
  } catch (err: any) {
    console.warn("[flare] Failed to store OTP in KV:", err.message)
  }

  // 2. Call Nitro hook (allows custom email / SMS / WhatsApp / Telegram providers)
  const nitroApp = (globalThis as any).useNitroApp?.()
  const hasHook = Boolean(
    (nitroApp?.hooks as any)?.hasHooks?.("flare:auth:otp:send") ||
    (nitroApp?.hooks as any)?.hookMap?.["flare:auth:otp:send"]?.length,
  )
  let hookHandled = false
  if (hasHook) {
    const payload = {
      email: cleanEmail,
      code,
      type: "otp" as const,
      handled: true,
    }
    try {
      await (nitroApp.hooks as any)?.callHook("flare:auth:otp:send", payload)
      hookHandled = payload.handled !== false
    } catch (err: any) {
      console.warn("[flare] Custom OTP hook error:", err?.message || err)
    }
  }

  // 3. Fallback to native sendEmail if not handled by hook
  if (!hookHandled) {
    try {
      await sendEmail(
        {
          to: cleanEmail,
          subject: `Your Login Code: ${code}`,
          text: `Your verification code is: ${code}\nThis code will expire in ${Math.round(ttl / 60)} minutes.`,
          html: `<p>Your verification code is: <strong>${escapeHtml(code)}</strong></p><p>This code will expire in ${escapeHtml(String(Math.round(ttl / 60)))} minutes.</p>`,
        },
        event,
      )
    } catch (err: any) {
      console.error("[flare] Failed to send OTP email:", err?.message || err)
      return { sent: false, expiresAt, error: "Failed to send verification code" }
    }
  }

  return { sent: true, expiresAt }
}

/**
 * Verifies a submitted OTP code for an email address against KV.
 *
 * @example
 *   ;```ts
 *   const result = await verifyOTPCode(event, "user@example.com", "123456")
 *   if (result.valid) {
 *     console.log("OTP successfully verified")
 *   }
 *   ```
 */
export async function verifyOtpCode(
  event: RequestEvent,
  email: string,
  code: string,
): Promise<VerifyOTPResult> {
  const cleanEmail = email.trim().toLowerCase()
  const cleanCode = code.trim()

  // Rate limit: max 10 verification attempts per 10 minutes per email
  await assertRateLimit(event, {
    key: `auth:otp:verify:${cleanEmail}`,
    max: 10,
    window: "10m",
    message: "Too many verification attempts. Please request a new code.",
  }).catch((err: any) => {
    if (err?.statusCode === 429) throw err
  })

  let kv: any
  try {
    kv = getKVBinding("KV", event)
  } catch {
    throw createError({
      statusCode: 500,
      statusMessage: "Internal Server Error",
      message: "KV database binding not available",
    })
  }

  const raw = await kv.get(`otp:${cleanEmail}`, { type: "json" })
  if (!raw) {
    return { valid: false, reason: "expired" }
  }

  const record = raw as OTPRecord

  if (record.expiresAt && Date.now() > record.expiresAt) {
    await kv.delete(`otp:${cleanEmail}`)
    return { valid: false, reason: "expired" }
  }

  // Enforce max 5 attempts before invalidation (rate limiting)
  if (record.attempts >= 5) {
    await kv.delete(`otp:${cleanEmail}`)
    return { valid: false, reason: "too_many_attempts" }
  }

  const inputHash = await hashSessionToken(cleanCode)
  // Constant-time hash verification to prevent timing attacks
  if (!timingSafeEqualString(inputHash, record.codeHash)) {
    record.attempts += 1
    const remainingTtl = record.expiresAt
      ? Math.max(1, Math.ceil((record.expiresAt - Date.now()) / 1000))
      : 300
    await kv.put(`otp:${cleanEmail}`, JSON.stringify(record), {
      expirationTtl: remainingTtl,
    })
    return { valid: false, reason: "invalid_code", attemptsRemaining: 5 - record.attempts }
  }

  // Successfully verified — burn the OTP immediately
  await kv.delete(`otp:${cleanEmail}`)
  return { valid: true }
}

/**
 * Sends a passwordless magic sign-in link to the specified email address.
 *
 * @example
 *   ;```ts
 *   const result = await sendMagicLink(event, "user@example.com")
 *   if (result.sent) {
 *     console.log("Magic link sent successfully")
 *   }
 *   ```
 */
export async function sendMagicLink(
  event: RequestEvent,
  email: string,
  options: { ttl?: number } = {},
): Promise<SendMagicLinkResult> {
  const cleanEmail = email.trim().toLowerCase()

  // Rate limit: max 5 magic link requests per 10 minutes per email
  await assertRateLimit(event, {
    key: `auth:magic:send:${cleanEmail}`,
    max: 5,
    window: "10m",
    message: "Too many magic link requests. Please wait before requesting another.",
  }).catch((err: any) => {
    if (err?.statusCode === 429) throw err
  })

  const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "")
  const tokenHash = await hashSessionToken(token)

  const authConfig = getNuxtFlareConfig(event).auth
  const magicCfg =
    typeof authConfig.passwordless?.magicLink === "object"
      ? authConfig.passwordless.magicLink
      : undefined
  const ttl = options.ttl || magicCfg?.ttl || 900 // 15 minutes default
  const expiresAt = Date.now() + ttl * 1000

  // 1. Store hashed token in KV so raw tokens are never exposed at rest
  try {
    const kv = getKVBinding("KV", event)
    await kv.put(`magic:${tokenHash}`, JSON.stringify({ email: cleanEmail, expiresAt }), {
      expirationTtl: ttl,
    })
  } catch (err: any) {
    console.warn("[flare] Failed to store magic link in KV:", err?.message || err)
    return { sent: false, expiresAt, error: "Failed to store magic link" }
  }

  // 2. Build URL
  const requestUrl = getRequestURL(event)
  const origin = `${requestUrl.protocol}//${requestUrl.host}`
  const authPrefix = authConfig.prefix || "/api/auth"
  const url = `${origin}${authPrefix}/magic-link/verify?token=${token}`

  // 3. Call Nitro hook
  const nitroApp = (globalThis as any).useNitroApp?.()
  const hasHook = Boolean(
    (nitroApp?.hooks as any)?.hasHooks?.("flare:auth:magic-link:send") ||
    (nitroApp?.hooks as any)?.hookMap?.["flare:auth:magic-link:send"]?.length,
  )
  let hookHandled = false
  if (hasHook) {
    const payload = {
      email: cleanEmail,
      url,
      handled: true,
    }
    try {
      await (nitroApp.hooks as any)?.callHook("flare:auth:magic-link:send", payload)
      hookHandled = payload.handled !== false
    } catch (err: any) {
      console.warn("[flare] Custom magic-link hook error:", err?.message || err)
    }
  }

  // 4. Fallback to native sendEmail
  if (!hookHandled) {
    try {
      await sendEmail(
        {
          to: cleanEmail,
          subject: "Your Magic Sign-In Link",
          text: `Click here to sign in: ${url}\nThis link expires in ${Math.round(ttl / 60)} minutes.`,
          html: `<p>Click the link below to sign in:</p><p><a href="${sanitizeUrl(url)}">Sign In to Your Account</a></p><p>This link expires in ${escapeHtml(String(Math.round(ttl / 60)))} minutes.</p>`,
        },
        event,
      )
    } catch (err: any) {
      console.error("[flare] Failed to send magic link email:", err?.message || err)
      return { sent: false, expiresAt, error: "Failed to send magic link" }
    }
  }

  return { sent: true, expiresAt }
}

/**
 * Verifies and consumes a passwordless magic sign-in link token.
 *
 * @example
 *   ;```ts
 *   const result = await verifyMagicLinkToken(event, token)
 *   if (result.valid) {
 *     console.log("Verified email:", result.email)
 *   }
 *   ```
 */
export async function verifyMagicLinkToken(
  event: RequestEvent,
  token: string,
): Promise<VerifyMagicLinkResult> {
  let kv: any
  try {
    kv = getKVBinding("KV", event)
  } catch {
    return { valid: false }
  }

  const tokenHash = await hashSessionToken(token)
  const kvKey = `magic:${tokenHash}`

  const data = (await kv.get(kvKey, { type: "json" })) as {
    email: string
    expiresAt: number
  } | null
  if (!data || !data.email) {
    return { valid: false }
  }

  // Check expiration explicitly in case KV TTL purge is delayed
  if (data.expiresAt && Date.now() > data.expiresAt) {
    await kv.delete(kvKey)
    return { valid: false }
  }

  // Burn token immediately
  await kv.delete(kvKey)
  return { valid: true, email: data.email }
}
