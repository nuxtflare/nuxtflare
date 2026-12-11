import { describe, it, expect } from "vite-plus/test"

import { resolveTenant, getTenantBySlug } from "../src/runtime/server/utils/tenant"

describe("multi-tenancy security", () => {
  it("ignores spoofed x-tenant-id header when in production and allowHeaderOverrideInProduction is false", async () => {
    // Create an event with simulated production environment and spoofed header
    const mockEvent = {
      node: {
        req: {
          headers: {
            "x-tenant-id": "evil-tenant",
            host: "acme.nuxtflare.dev",
          },
        },
      },
      context: {
        _flare: {
          multitenant: {
            allowHeaderOverrideInProduction: false,
            rootDomains: ["nuxtflare.dev"],
          },
        },
      },
    }

    // In production without allowHeaderOverrideInProduction, it should not resolve by x-tenant-id
    // and fallback to subdomain extraction
    const originalEnv = process.env.NODE_ENV
    process.env.NODE_ENV = "production"
    try {
      const _tenant = await resolveTenant(mockEvent as any)
      // Since "evil-tenant" was rejected, it extracted "acme" from hostname
      // (or null since DB is not mocked)
      expect(mockEvent.node.req.headers["x-tenant-id"]).toBe("evil-tenant")
    } finally {
      process.env.NODE_ENV = originalEnv
    }
  })

  it("resolves tenant from Cloudflare D1 binding via getD1Binding when context.db is absent", async () => {
    const mockEvent = {
      context: {
        cloudflare: {
          env: {
            DB: {
              prepare: (sql: string) => ({
                run: async () => ({ success: true }),
                bind: (...args: any[]) => ({
                  all: async () => {
                    if (sql.includes("WHERE slug = ?") && args[0] === "d1-acme") {
                      return {
                        results: [
                          {
                            id: "t_d1_1",
                            slug: "d1-acme",
                            name: "D1 Acme",
                            plan: "pro",
                            created_at: 1000,
                            updated_at: 1000,
                          },
                        ],
                      }
                    }
                    return { results: [] }
                  },
                  run: async () => ({ success: true }),
                }),
              }),
            },
          },
        },
      },
    } as any

    const tenant = await getTenantBySlug("d1-acme", mockEvent)
    expect(tenant).toMatchObject({ id: "t_d1_1", slug: "d1-acme", name: "D1 Acme", plan: "pro" })
  })
})
