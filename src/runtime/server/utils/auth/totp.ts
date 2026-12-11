import { decryptToken, encryptToken, timingSafeEqualString } from "../crypto"
export { timingSafeEqualString }
export const encryptTotpSecret = encryptToken
export const decryptTotpSecret = decryptToken

/**
 * Pure Edge Web Crypto RFC 6238 TOTP implementation. Zero external npm dependencies — runs in
 * <0.1ms on Cloudflare Workers.
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

/**
 * Generates a random Base32 secret for TOTP registration.
 *
 * @example
 *   ;```ts
 *   const secret = generateBase32Secret() // e.g. "JBSWY3DPEHPK3PXP"
 *   ```
 */
export function generateBase32Secret(length = 20): string {
  const randomBytes = new Uint8Array(length)
  crypto.getRandomValues(randomBytes)
  let secret = ""
  for (let i = 0; i < randomBytes.length; i++) {
    secret += BASE32_ALPHABET[randomBytes[i] % 32]
  }
  return secret
}

export function base32ToBytes(base32: string): Uint8Array {
  const cleaned = base32.toUpperCase().replace(/=+$/, "")
  let bits = 0
  let value = 0
  const output: number[] = []

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i])
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }

  return new Uint8Array(output)
}

/**
 * Generates the current 6-digit TOTP code for a secret.
 *
 * @example
 *   ;```ts
 *   const code = await generateTOTPCode(secret) // "123456"
 *   ```
 */
export async function generateTotpCode(secret: string, timeStep = 30): Promise<string> {
  const plainSecret = secret.startsWith("enc:") ? await decryptToken(secret) : secret
  const keyBytes = base32ToBytes(plainSecret)
  const counter = Math.floor(Date.now() / 1000 / timeStep)

  // Buffer of 8 bytes for counter
  const counterBuffer = new ArrayBuffer(8)
  const view = new DataView(counterBuffer)
  view.setBigUint64(0, BigInt(counter))

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes as unknown as BufferSource,
    { name: "HMAC", hash: { name: "SHA-1" } },
    false,
    ["sign"],
  )

  const signature = await crypto.subtle.sign("HMAC", cryptoKey, counterBuffer)
  const sigBytes = new Uint8Array(signature)

  const offset = sigBytes[sigBytes.length - 1] & 15
  const codeInt =
    ((sigBytes[offset] & 127) << 24) |
    ((sigBytes[offset + 1] & 255) << 16) |
    ((sigBytes[offset + 2] & 255) << 8) |
    (sigBytes[offset + 3] & 255)

  const otp = codeInt % 1000000
  return otp.toString().padStart(6, "0")
}

/**
 * Validates a 6-digit TOTP code with +/- 1 step drift tolerance (90-second validity).
 *
 * @example
 *   ;```ts
 *   const isValid = await verifyTOTPCode(secret, "123456")
 *   ```
 */
export async function verifyTotpCode(
  secret: string,
  userCode: string,
  timeStep = 30,
): Promise<boolean> {
  const cleanCode = userCode.trim()
  if (!/^\d{6}$/.test(cleanCode)) return false

  const plainSecret = secret.startsWith("enc:") ? await decryptToken(secret) : secret
  const keyBytes = base32ToBytes(plainSecret)
  const currentStep = Math.floor(Date.now() / 1000 / timeStep)

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes as unknown as BufferSource,
    { name: "HMAC", hash: { name: "SHA-1" } },
    false,
    ["sign"],
  )

  // Check current step, previous step (-1), and next step (+1)
  for (const stepOffset of [-1, 0, 1]) {
    const step = currentStep + stepOffset
    const counterBuffer = new ArrayBuffer(8)
    const view = new DataView(counterBuffer)
    view.setBigUint64(0, BigInt(step))

    const signature = await crypto.subtle.sign("HMAC", cryptoKey, counterBuffer)
    const sigBytes = new Uint8Array(signature)

    const offset = sigBytes[sigBytes.length - 1] & 15
    const codeInt =
      ((sigBytes[offset] & 127) << 24) |
      ((sigBytes[offset + 1] & 255) << 16) |
      ((sigBytes[offset + 2] & 255) << 8) |
      (sigBytes[offset + 3] & 255)

    const expectedCode = (codeInt % 1000000).toString().padStart(6, "0")
    if (timingSafeEqualString(expectedCode, cleanCode)) {
      return true
    }
  }

  return false
}

export async function hashBackupCode(code: string): Promise<string> {
  const clean = code.trim().toUpperCase()
  const encoder = new TextEncoder()
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoder.encode(clean))
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

/**
 * Generates cleartext and hashed backup codes for account recovery.
 *
 * @example
 *   ;```ts
 *   const { rawCodes, hashedCodes } = await generateBackupCodes(8)
 *   ```
 */
export async function generateBackupCodes(
  count = 8,
): Promise<{ rawCodes: string[]; hashedCodes: string[] }> {
  const rawCodes: string[] = []
  const hashedCodes: string[] = []

  for (let i = 0; i < count; i++) {
    const bytes = new Uint8Array(5)
    crypto.getRandomValues(bytes)
    const code = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 8)
      .toUpperCase()
    rawCodes.push(code)
    hashedCodes.push(await hashBackupCode(code))
  }

  return { rawCodes, hashedCodes }
}

/**
 * Verifies a cleartext backup code against a list of SHA-256 hashed codes in constant time.
 *
 * @example
 *   ;```ts
 *   const { valid, matchingHash } = await verifyBackupCode("ABCD1234", storedHashes)
 *   ```
 */
export async function verifyBackupCode(
  rawCode: string,
  hashedCodes: string[],
): Promise<{ valid: boolean; matchingHash?: string }> {
  const inputHash = await hashBackupCode(rawCode)
  for (const storedHash of hashedCodes) {
    if (timingSafeEqualString(inputHash, storedHash)) {
      return { valid: true, matchingHash: storedHash }
    }
  }
  return { valid: false }
}

/** Builds standard otpauth URL for Google Authenticator / 1Password. */
export function buildOtpAuthUrl(options: {
  issuer: string
  accountName: string
  secret: string
}): string {
  const { issuer, accountName, secret } = options
  const label = encodeURIComponent(`${issuer}:${accountName}`)
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
}

/**
 * Generates the otpauth:// URL for a TOTP secret. The client is responsible for rendering the QR
 * code from this URL (e.g. via qrcode-vue or a native QR renderer) — the server returns the URL
 * rather than an SVG so authenticator apps always receive a clean, scannable code.
 *
 * @example
 *   ;```ts
 *   const url = generateTotpUrl({ issuer: "My App", accountName: "user@example.com", secret })
 *   ```
 */
export function generateTotpUrl(options: {
  issuer: string
  accountName: string
  secret: string
}): string {
  return buildOtpAuthUrl(options)
}
