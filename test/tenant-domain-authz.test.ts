import { describe, it, expect, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { registerCustomDomain } from "../src/runtime/server/utils/domains"

describe("Tenant Domain Authorization & Fail-Closed Security", () => {
  describe("Platform Domain Hijack Protection", () => {
    it("rejects registering platform root domain as custom domain", async () => {
      const mockEvent: any = {
        context: {
          flare: {
            multitenant: { rootDomains: ["nuxtflare.dev"] },
          },
        },
      }

      await expect(
        registerCustomDomain("tenant-1", "nuxtflare.dev", {}, mockEvent),
      ).rejects.toThrow(
        /cannot be registered as a custom domain because it is a subdomain of platform root domain/,
      )
    })

    it("rejects registering subdomain of platform root domain as custom domain", async () => {
      const mockEvent: any = {
        context: {
          flare: {
            multitenant: { rootDomains: ["nuxtflare.dev"] },
          },
        },
      }

      await expect(
        registerCustomDomain("tenant-1", "auth.nuxtflare.dev", {}, mockEvent),
      ).rejects.toThrow(
        /cannot be registered as a custom domain because it is a subdomain of platform root domain/,
      )
    })
  })
})
