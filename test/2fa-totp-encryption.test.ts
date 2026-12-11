import { describe, it, expect, beforeEach, afterEach } from "vite-plus/test"

import {
  encryptTotpSecret,
  decryptTotpSecret,
  generateBase32Secret,
  generateTotpCode,
  verifyTotpCode,
} from "../src/runtime/server/utils/auth/totp"
import { encryptToken, decryptToken } from "../src/runtime/server/utils/crypto"

describe("2FA TOTP Encryption", () => {
  const originalGetAuthSession = (globalThis as any).getAuthSession

  beforeEach(() => {
    ;(globalThis as any).getAuthSession = async (event: any) => event?.context?._session || {}
  })

  afterEach(() => {
    ;(globalThis as any).getAuthSession = originalGetAuthSession
  })

  it("encrypts TOTP secret with AES-256-GCM format (enc:...)", async () => {
    const rawSecret = generateBase32Secret()
    const encrypted = await encryptToken(rawSecret)

    expect(encrypted.startsWith("enc:")).toBe(true)
    expect(encrypted).not.toBe(rawSecret)
  })

  it("decrypts encrypted TOTP secret and successfully verifies generated TOTP code", async () => {
    const rawSecret = generateBase32Secret()
    const encrypted = await encryptToken(rawSecret)

    const decrypted = await decryptToken(encrypted)
    expect(decrypted).toBe(rawSecret)

    const code = await generateTotpCode(rawSecret)
    const isValid = await verifyTotpCode(decrypted, code)
    expect(isValid).toBe(true)
  })

  it("decryptToken maintains backward compatibility with unencrypted legacy secrets", async () => {
    const legacySecret = "JBSWY3DPEHPK3PXP"
    const decrypted = await decryptToken(legacySecret)
    expect(decrypted).toBe(legacySecret)

    const code = await generateTotpCode(legacySecret)
    const isValid = await verifyTotpCode(decrypted, code)
    expect(isValid).toBe(true)
  })

  it("verifyTotpCode and generateTotpCode transparently handle encrypted (enc:...) secrets", async () => {
    const rawSecret = generateBase32Secret()
    const encrypted = await encryptTotpSecret(rawSecret)
    expect(await decryptTotpSecret(encrypted)).toBe(rawSecret)

    const code = await generateTotpCode(encrypted)
    expect(await verifyTotpCode(encrypted, code)).toBe(true)
  })
})
