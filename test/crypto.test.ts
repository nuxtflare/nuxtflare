import { describe, it, expect } from "vite-plus/test"

import {
  encryptToken,
  decryptToken,
  timingSafeEqualString,
  signHmacSha256,
  verifyHmacSha256,
  nanoid,
} from "../src/runtime/server/utils/crypto"
import { safeRedirect } from "../src/runtime/server/utils/string"

describe("crypto utilities", () => {
  it("timingSafeEqualString correctly compares equal strings", () => {
    expect(timingSafeEqualString("secret123", "secret123")).toBe(true)
  })

  it("timingSafeEqualString rejects unequal strings without timing leak", () => {
    expect(timingSafeEqualString("secret123", "wrong")).toBe(false)
    expect(timingSafeEqualString("secret123", "secret124")).toBe(false)
  })

  it("timingSafeEqualString handles strings of different lengths in constant time", () => {
    expect(timingSafeEqualString("short", "much-longer-string-with-extra-bytes")).toBe(false)
    expect(timingSafeEqualString("", "not-empty")).toBe(false)
    expect(timingSafeEqualString("", "")).toBe(true)
  })

  it("encrypts and decrypts tokens with AES-256-GCM round-trip", async () => {
    const original = "my-oauth-access-token-123456789"
    const encrypted = await encryptToken(original)
    expect(encrypted.startsWith("enc:")).toBe(true)

    const decrypted = await decryptToken(encrypted)
    expect(decrypted).toBe(original)
  })

  it("returns plaintext unchanged when decrypting unencrypted legacy tokens", async () => {
    const legacy = "raw-legacy-token"
    const decrypted = await decryptToken(legacy)
    expect(decrypted).toBe(legacy)
  })

  it("nanoid generates IDs of exact length without undefined artifacts", () => {
    expect(nanoid().length).toBe(21)
    expect(nanoid(10).length).toBe(10)
    expect(nanoid(4).length).toBe(4)

    // Verify across 1000 IDs: 64-char URL-safe alphabet, never includes "undefined"
    for (let i = 0; i < 1000; i++) {
      const id = nanoid(21)
      expect(id).toMatch(/^[a-zA-Z0-9_-]{21}$/)
      expect(id).not.toContain("undefined")
    }
  })
})

describe("safeRedirect open-redirect mitigation", () => {
  it("allows safe internal relative paths", () => {
    expect(safeRedirect("/dashboard")).toBe("/dashboard")
    expect(safeRedirect("/settings/profile?tab=security")).toBe("/settings/profile?tab=security")
    expect(safeRedirect("/")).toBe("/")
  })

  it("blocks external protocol-relative URLs", () => {
    expect(safeRedirect("//evil.com")).toBe("/")
    expect(safeRedirect("//attacker.site/phish", "/fallback")).toBe("/fallback")
  })

  it("blocks external absolute URLs", () => {
    expect(safeRedirect("https://evil.com")).toBe("/")
    expect(safeRedirect("http://evil.com/login", "/fallback")).toBe("/fallback")
    expect(safeRedirect("javascript:alert(1)")).toBe("/")
  })

  it("blocks backslash open-redirect bypass tricks", () => {
    expect(safeRedirect("/\\evil.com")).toBe("/")
    expect(safeRedirect("\\evil.com")).toBe("/")
  })

  it("blocks control characters and newlines", () => {
    expect(safeRedirect("/dashboard\r\nSet-Cookie: evil=1")).toBe("/")
    expect(safeRedirect("/dashboard\0evil")).toBe("/")
  })
})

describe("HMAC-SHA256 signing and verification", () => {
  const SECRET = "test-hmac-secret-32-bytes-long!!"

  it("signs a message and returns a 64-char hex string", async () => {
    const sig = await signHmacSha256("download_key_abc:1700000000000", SECRET)
    expect(typeof sig).toBe("string")
    expect(sig).toHaveLength(64)
    expect(/^[0-9a-f]+$/.test(sig)).toBe(true)
  })

  it("produces a deterministic signature for the same input + secret", async () => {
    const sig1 = await signHmacSha256("key:1700000000000", SECRET)
    const sig2 = await signHmacSha256("key:1700000000000", SECRET)
    expect(sig1).toBe(sig2)
  })

  it("produces different signatures for different data", async () => {
    const sig1 = await signHmacSha256("key:1700000000000", SECRET)
    const sig2 = await signHmacSha256("key:1700000000001", SECRET)
    expect(sig1).not.toBe(sig2)
  })

  it("produces different signatures for different secrets", async () => {
    const sig1 = await signHmacSha256("key:1700000000000", SECRET)
    const sig2 = await signHmacSha256("key:1700000000000", "different-secret")
    expect(sig1).not.toBe(sig2)
  })

  it("verifyHmacSha256 returns true for a valid signature", async () => {
    const data = "download_key_xyz:1700000000000"
    const sig = await signHmacSha256(data, SECRET)
    const valid = await verifyHmacSha256(data, sig, SECRET)
    expect(valid).toBe(true)
  })

  it("verifyHmacSha256 returns false for a tampered signature", async () => {
    const data = "download_key_xyz:1700000000000"
    const sig = await signHmacSha256(data, SECRET)
    const tampered = sig.slice(0, -4) + "0000"
    const valid = await verifyHmacSha256(data, tampered, SECRET)
    expect(valid).toBe(false)
  })

  it("verifyHmacSha256 returns false for wrong secret", async () => {
    const data = "download_key_xyz:1700000000000"
    const sig = await signHmacSha256(data, SECRET)
    const valid = await verifyHmacSha256(data, sig, "wrong-secret")
    expect(valid).toBe(false)
  })

  it("verifyHmacSha256 returns false for empty signature", async () => {
    expect(await verifyHmacSha256("some-data", "", SECRET)).toBe(false)
  })

  it("verifyHmacSha256 rejects prefix-extension attack (key:expires vs key:expiresx)", async () => {
    const data1 = "key_abc:1700000000000"
    const data2 = "key_abc:17000000000001" // extra digit — different timestamp
    const sig1 = await signHmacSha256(data1, SECRET)
    const valid = await verifyHmacSha256(data2, sig1, SECRET)
    expect(valid).toBe(false)
  })
})
