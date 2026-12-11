import type { RequestEvent } from "nuxt/server"

import { getSessionSecret } from "./config"

/**
 * Constant-time string equality check using byte-level XOR comparison to prevent timing attacks.
 *
 * Both strings are UTF-8 encoded into fixed-length buffers of `Math.max(lenA, lenB)` bytes before
 * comparison so that length differences do not leak via early exit — a classic timing side-channel
 * in naive implementations that return early on `a.length !== b.length`.
 *
 * @example
 *   ;```ts
 *   const valid = timingSafeEqualString(sigA, sigB)
 *   ```
 */
export function timingSafeEqualString(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false
  const encoder = new TextEncoder()
  const bufA = encoder.encode(a)
  const bufB = encoder.encode(b)
  const len = Math.max(bufA.byteLength, bufB.byteLength)
  // Pad to equal length so the XOR loop always runs the same number of iterations.
  const padA = new Uint8Array(len)
  const padB = new Uint8Array(len)
  padA.set(bufA)
  padB.set(bufB)
  let diff = 0
  for (let i = 0; i < len; i++) {
    diff |= padA[i]! ^ padB[i]!
  }
  // Additionally OR the length difference so strings of unequal *byte* length never compare equal.
  diff |= bufA.byteLength ^ bufB.byteLength
  return diff === 0
}

/** Alias for timingSafeEqualString */
export const constantTimeEqual = timingSafeEqualString

// ─── Cryptographically Secure ID Generation ─────────────────────────────────

const NANOID_CHARS = "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLFGQZbfghjklqvwyzrict_"

/**
 * Generates a cryptographically secure URL-friendly unique identifier using Web Crypto.
 *
 * @example
 *   ;```ts
 *   const id = nanoid() // "V1StGXR8_Z5jdHi6B-myT"
 *   ```
 */
export function nanoid(size = 21): string {
  const bytes = new Uint8Array(size)
  crypto.getRandomValues(bytes)
  let id = ""
  for (let i = 0; i < size; i++) {
    id += NANOID_CHARS[bytes[i]! & 63]
  }
  return id
}

// ─── AES-256-GCM token encryption (OAuth access/refresh tokens, etc.) ───────────

/**
 * Prefix that marks a value as encrypted by {@link encryptToken}. Values without this prefix are
 * treated as raw plaintext on read (see {@link decryptToken}).
 */
const ENC_PREFIX = "enc:"
const ENC_V2_PREFIX = "enc:v2:"

/**
 * Resolves the symmetric key source for token encryption. Mirrors the env-var chain used by the
 * session layer via getSessionSecret(event).
 */
function resolveTokenSecret(event?: RequestEvent): string {
  return getSessionSecret(event)
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

function hexToBytes(hex: string): Uint8Array {
  return new Uint8Array(hex.match(/.{1,2}/g)?.map((b) => parseInt(b, 16)) || [])
}

/**
 * Derives an AES-256-GCM key from a password using HKDF-SHA-256 with a per-ciphertext salt (falling
 * back to the legacy fixed salt only when decrypting v1 payloads).
 */
async function deriveAesGcmKey(
  password: string,
  usage: KeyUsage[],
  salt?: Uint8Array,
): Promise<CryptoKey> {
  const encoder = new TextEncoder()
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    { name: "HKDF" },
    false,
    ["deriveKey"],
  )
  const effectiveSalt = salt
    ? new Uint8Array(salt)
    : new Uint8Array(encoder.encode("flare-token-encryption-v1"))
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: effectiveSalt,
      info: encoder.encode("AES-GCM-256"),
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    usage,
  )
}

/**
 * Encrypts a sensitive string (e.g. an OAuth access/refresh token) with AES-256-GCM using a
 * per-ciphertext random 16-byte HKDF salt and 12-byte IV (`enc:v2:<saltHex>:<ivHex><cipherHex>`).
 *
 * @example
 *   ;```ts
 *   const ciphertext = await encryptToken(accessToken, event)
 *   ```
 */
export async function encryptToken(plaintext: string, event?: RequestEvent): Promise<string> {
  if (!plaintext) return ""
  const password = resolveTokenSecret(event)
  const encoder = new TextEncoder()
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await deriveAesGcmKey(password, ["encrypt"], salt)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(plaintext),
  )
  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength)
  combined.set(iv, 0)
  combined.set(new Uint8Array(ciphertext), iv.byteLength)
  return `${ENC_V2_PREFIX}${bytesToHex(salt)}:${bytesToHex(combined)}`
}

/**
 * Decrypts a value produced by {@link encryptToken} (supports both `enc:v2:` with per-ciphertext
 * HKDF salt and legacy `enc:` payloads). Values that do not start with `enc:` are returned as-is.
 * Decryption failures resolve to an empty string.
 *
 * @example
 *   ;```ts
 *   const plaintext = await decryptToken(ciphertext, event)
 *   ```
 */
export async function decryptToken(ciphertext: string, event?: RequestEvent): Promise<string> {
  if (!ciphertext) return ""
  // If already plaintext (not encrypted with enc: prefix), return as-is.
  if (!ciphertext.startsWith(ENC_PREFIX)) return ciphertext
  try {
    const password = resolveTokenSecret(event)
    let salt: Uint8Array | undefined
    let payloadHex: string
    if (ciphertext.startsWith(ENC_V2_PREFIX)) {
      const rest = ciphertext.slice(ENC_V2_PREFIX.length)
      const colonIdx = rest.indexOf(":")
      if (colonIdx === -1) return ""
      salt = hexToBytes(rest.slice(0, colonIdx))
      if (salt.byteLength < 16) return ""
      payloadHex = rest.slice(colonIdx + 1)
    } else {
      payloadHex = ciphertext.slice(ENC_PREFIX.length)
    }
    const key = await deriveAesGcmKey(password, ["decrypt"], salt)
    const bytes = hexToBytes(payloadHex)
    if (bytes.byteLength < 13) return ""
    const iv = bytes.slice(0, 12)
    const data = bytes.slice(12)
    const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data)
    return new TextDecoder().decode(decrypted)
  } catch {
    return ""
  }
}

// ─── HMAC-SHA256 URL & Payload Signing ──────────────────────────────────────

/**
 * Computes an HMAC-SHA256 hex signature using standard Web Crypto. Used for tamper-proof download
 * URLs, signed query parameters, and webhooks.
 *
 * @example
 *   ;```ts
 *   const signature = await signHmacSha256("payload-data", event)
 *   ```
 */
export async function signHmacSha256(
  data: string,
  secretOrEvent?: string | RequestEvent,
): Promise<string> {
  const secret =
    typeof secretOrEvent === "string" ? secretOrEvent : resolveTokenSecret(secretOrEvent)
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(data))
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

/**
 * Verifies an HMAC-SHA256 hex signature in constant time.
 *
 * @example
 *   ;```ts
 *   const isValid = await verifyHmacSha256("payload-data", signature, event)
 *   ```
 */
export async function verifyHmacSha256(
  data: string,
  signature: string,
  secretOrEvent?: string | RequestEvent,
): Promise<boolean> {
  if (!signature || !data) return false
  const expected = await signHmacSha256(data, secretOrEvent)
  return timingSafeEqualString(expected, signature)
}
