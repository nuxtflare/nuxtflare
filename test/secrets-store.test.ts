import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { getSecretsStoreBinding, getStoreSecret, secretsStore } from "../src/runtime/secrets-store"

describe("Cloudflare Secrets Store binding", () => {
  afterEach(() => {
    delete (globalThis as any).__env__
    delete (globalThis as any).__flare_env__
    delete process.env.TEST_STORE_SECRET
  })

  it("reads secret value from Secrets Store binding", async () => {
    const getMock = vi.fn().mockResolvedValue("sk_live_abc123")
    ;(globalThis as any).__env__ = {
      STRIPE_SECRET: { get: getMock },
    }

    expect(await secretsStore.get("STRIPE_SECRET")).toBe("sk_live_abc123")
    expect(getMock).toHaveBeenCalledTimes(1)
  })

  it("falls back to process.env in dev when binding is absent", async () => {
    process.env.TEST_STORE_SECRET = "dev-fallback-secret"
    expect(await getStoreSecret("TEST_STORE_SECRET")).toBe("dev-fallback-secret")
  })

  it("throws a clear error when binding is missing", () => {
    expect(() => getSecretsStoreBinding("MISSING_SECRET")).toThrow(
      /Cloudflare Secrets Store binding "MISSING_SECRET" was not found/,
    )
  })
})
