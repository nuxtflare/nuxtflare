import { describe, it, expect } from "vite-plus/test"

import {
  isBcryptHash,
  isDjangoPbkdf2Hash,
  isSha1Hash,
  detectHashType,
  verifyDjangoPbkdf2,
  verifySha1,
  verifyLegacyPassword,
} from "../src/runtime/server/utils/auth/legacy-hash"

describe("legacy-hash detectors", () => {
  it("detects bcrypt hashes", () => {
    expect(isBcryptHash("$2b$12$abcdefghijklmnopqrstuvuXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX")).toBe(true)
    expect(isBcryptHash("$2a$10$someHashValue")).toBe(true)
    expect(isBcryptHash("$2y$10$someHashValue")).toBe(true)
    expect(isBcryptHash("pbkdf2_sha256$...")).toBe(false)
    expect(isBcryptHash("notabcrypt")).toBe(false)
  })

  it("detects Django pbkdf2_sha256 hashes", () => {
    expect(isDjangoPbkdf2Hash("pbkdf2_sha256$260000$salt$hash=")).toBe(true)
    expect(isDjangoPbkdf2Hash("$2b$12$...")).toBe(false)
  })

  it("detects plain SHA-1 hashes (40-char hex)", () => {
    expect(isSha1Hash("aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d")).toBe(true) // sha1("hello")
    expect(isSha1Hash("aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d".toUpperCase())).toBe(true)
    expect(isSha1Hash("tooshort")).toBe(false)
    expect(isSha1Hash("aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434dXXXX")).toBe(false)
  })

  it("detects unknown format", () => {
    expect(detectHashType("somearbitrarystring")).toBe("unknown")
    expect(detectHashType("$2b$12$valid")).toBe("bcrypt")
    expect(detectHashType("pbkdf2_sha256$1$a$b")).toBe("pbkdf2_sha256")
    expect(detectHashType("aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d")).toBe("sha1")
  })
})

describe("verifyDjangoPbkdf2", () => {
  it("verifies a known Django PBKDF2-SHA256 hash", async () => {
    // Generated with Python: from django.contrib.auth.hashers import make_password
    // make_password('testpassword123', 'testsalt', 'pbkdf2_sha256') with 1 iteration for speed
    // We generate a fresh one here using Web Crypto so the test is self-contained.
    const password = "testpassword"
    const salt = "testsalt"
    const iterations = 1

    // Derive expected hash the same way our function does
    const encoder = new TextEncoder()
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"],
    )
    const derivedBits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(salt), iterations },
      keyMaterial,
      256,
    )
    const derivedBase64 = btoa(String.fromCharCode(...new Uint8Array(derivedBits)))
    const hash = `pbkdf2_sha256$${iterations}$${salt}$${derivedBase64}`

    const result = await verifyDjangoPbkdf2(password, hash)
    expect(result).toBe(true)

    const wrongResult = await verifyDjangoPbkdf2("wrongpassword", hash)
    expect(wrongResult).toBe(false)
  })

  it("returns false for non-pbkdf2 hashes", async () => {
    expect(await verifyDjangoPbkdf2("password", "$2b$12$not_pbkdf2")).toBe(false)
  })
})

describe("verifySha1", () => {
  it("verifies a known SHA-1 hash", async () => {
    // sha1("hello") = aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d
    const result = await verifySha1("hello", "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d")
    expect(result).toBe(true)
  })

  it("rejects wrong password", async () => {
    const result = await verifySha1("wrong", "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d")
    expect(result).toBe(false)
  })

  it("is case-insensitive on hash string", async () => {
    const result = await verifySha1("hello", "AAF4C61DDCC5E8A2DABEDE0F3B482CD9AEA9434D")
    expect(result).toBe(true)
  })

  it("returns false for non-sha1 hashes", async () => {
    expect(await verifySha1("hello", "notasha1hash")).toBe(false)
  })
})

describe("verifyLegacyPassword", () => {
  it("dispatches to sha1 verifier correctly", async () => {
    const { valid, type } = await verifyLegacyPassword(
      "hello",
      "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d",
    )
    expect(type).toBe("sha1")
    expect(valid).toBe(true)
  })

  it("returns invalid for unknown hash type", async () => {
    const { valid, type } = await verifyLegacyPassword("password", "unknownhashformat")
    expect(type).toBe("unknown")
    expect(valid).toBe(false)
  })
})
