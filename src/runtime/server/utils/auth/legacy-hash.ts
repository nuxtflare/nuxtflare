/**
 * Legacy password hash verification helpers for migrating users from other auth systems.
 *
 * NuxtFlare Auth uses `scrypt` (via `@noble/hashes/scrypt`) for all new hashes. This module
 * provides pure-Web-Crypto / pure-JS fallbacks to verify passwords stored in older formats so that
 * users can log in with their existing password, which is then transparently re-hashed to scrypt on
 * successful verification.
 *
 * Supported legacy formats:
 *
 * - Bcrypt — `$2a$`, `$2b$`, `$2x$`, `$2y$` prefix (requires `bcryptjs` dev dep)
 * - Django PBKDF2-SHA256 — `pbkdf2_sha256$<iterations>$<salt>$<hash>` format (pure Web Crypto)
 * - SHA-1 — 40-char hex (plain SHA-1, common in very old Rails / PHP apps)
 * - MD5 — 32-char hex (plain MD5 — not supported, Web Crypto lacks MD5)
 *
 * Usage in `defineNuxtFlareAuth`:
 *
 * ```ts
 * emailAndPassword: {
 *   verifyLegacyPassword: async (password, hash) => {
 *     return verifyLegacyPassword(password, hash)
 *   }
 * }
 * ```
 */

// ─── bcrypt ──────────────────────────────────────────────────────────────────

/** Returns true if `hash` looks like a bcrypt hash (`$2a$`, `$2b$`, `$2x$`, `$2y$`). */
export function isBcryptHash(hash: string): boolean {
  return /^\$2[abxy]\$\d{2}\$/.test(hash)
}

/**
 * Verifies a password against a bcrypt hash using `bcryptjs` (pure JS, works on CF Workers).
 * Returns `false` if `bcryptjs` is not installed — install it as a dev dependency and add it to
 * `optimizeDeps.include` / `noExternal` if needed.
 */
export async function verifyBcrypt(password: string, hash: string): Promise<boolean> {
  if (!isBcryptHash(hash)) return false
  try {
    // Dynamic import so projects that don't have bcryptjs pay zero cost.
    const bcrypt = await import("bcryptjs" as string).catch(() => null)
    if (!bcrypt) return false
    return bcrypt.compare(password, hash)
  } catch {
    return false
  }
}

// ─── Django PBKDF2-SHA256 ────────────────────────────────────────────────────

/**
 * Returns true if `hash` is a Django-style PBKDF2-SHA256 hash. Format:
 * `pbkdf2_sha256$<iterations>$<salt>$<hash_base64>`
 */
export function isDjangoPbkdf2Hash(hash: string): boolean {
  return hash.startsWith("pbkdf2_sha256$")
}

/**
 * Verifies a password against a Django PBKDF2-SHA256 hash using the Web Crypto API. This works
 * without any external library on Cloudflare Workers.
 */
export async function verifyDjangoPbkdf2(password: string, hash: string): Promise<boolean> {
  if (!isDjangoPbkdf2Hash(hash)) return false
  try {
    const parts = hash.split("$")
    if (parts.length < 4) return false
    // parts: ["pbkdf2_sha256", iterations, salt, hashB64]
    const iterations = parseInt(parts[1]!, 10)
    const salt = parts[2]!
    // The rest of the segments joined (hash may contain `$` characters in some variants)
    const expectedBase64 = parts.slice(3).join("$")

    const encoder = new TextEncoder()
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"],
    )
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        salt: encoder.encode(salt),
        iterations,
      },
      keyMaterial,
      256,
    )
    const derivedBase64 = btoa(String.fromCharCode(...new Uint8Array(derivedBits)))
    // Constant-time comparison
    const a = encoder.encode(derivedBase64)
    const b = encoder.encode(expectedBase64)
    if (a.byteLength !== b.byteLength) return false
    let diff = 0
    for (let i = 0; i < a.byteLength; i++) diff |= a[i]! ^ b[i]!
    return diff === 0
  } catch {
    return false
  }
}

// ─── Plain SHA-1 (legacy Rails / PHP apps) ───────────────────────────────────

/** Returns true if `hash` looks like a plain 40-char hex SHA-1 digest. */
export function isSha1Hash(hash: string): boolean {
  return /^[0-9a-f]{40}$/i.test(hash)
}

/**
 * Verifies a password against a plain SHA-1 hex hash using Web Crypto. Note: SHA-1 is
 * cryptographically broken — this is provided only for migration.
 */
export async function verifySha1(password: string, hash: string): Promise<boolean> {
  if (!isSha1Hash(hash)) return false
  try {
    const encoder = new TextEncoder()
    const digest = await crypto.subtle.digest("SHA-1", encoder.encode(password))
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
    // Constant-time compare
    const a = encoder.encode(hex.toLowerCase())
    const b = encoder.encode(hash.toLowerCase())
    if (a.byteLength !== b.byteLength) return false
    let diff = 0
    for (let i = 0; i < a.byteLength; i++) diff |= a[i]! ^ b[i]!
    return diff === 0
  } catch {
    return false
  }
}

// ─── Unified verifier ────────────────────────────────────────────────────────

export type LegacyHashType = "bcrypt" | "pbkdf2_sha256" | "sha1" | "unknown"

/** Detects the hash type from the hash string. */
export function detectHashType(hash: string): LegacyHashType {
  if (isBcryptHash(hash)) return "bcrypt"
  if (isDjangoPbkdf2Hash(hash)) return "pbkdf2_sha256"
  if (isSha1Hash(hash)) return "sha1"
  return "unknown"
}

/**
 * Verifies a password against any supported legacy hash format. Returns `{ valid: boolean; type:
 * LegacyHashType }`.
 *
 * Use this inside `verifyLegacyPassword` callback in `defineNuxtFlareAuth` options:
 *
 * ```ts
 * emailAndPassword: {
 *   verifyLegacyPassword: async (password, hash) => {
 *     const { valid } = await verifyLegacyPassword(password, hash)
 *     return valid
 *   }
 * }
 * ```
 */
export async function verifyLegacyPassword(
  password: string,
  hash: string,
): Promise<{ valid: boolean; type: LegacyHashType }> {
  const type = detectHashType(hash)
  let valid = false

  switch (type) {
    case "bcrypt":
      valid = await verifyBcrypt(password, hash)
      break
    case "pbkdf2_sha256":
      valid = await verifyDjangoPbkdf2(password, hash)
      break
    case "sha1":
      valid = await verifySha1(password, hash)
      break
    case "unknown":
    default:
      valid = false
  }

  return { valid, type }
}
