import { describe, expect, it } from "vite-plus/test"

import {
  type ConnectionStore,
  createConnectionVault,
  defineConnection,
} from "../src/runtime/server/utils/connections"

function createMemoryStore() {
  const data = new Map<string, any>()
  const store: ConnectionStore = {
    async get(key) {
      return data.get(key) ?? null
    },
    async set(key, value) {
      data.set(key, value)
    },
    async delete(key) {
      data.delete(key)
    },
    async list(prefix) {
      return Array.from(data.keys()).filter((k) => k.startsWith(prefix))
    },
  }
  return { data, store }
}

describe("Encrypted Connections Vault", () => {
  it("applies defaults via defineConnection", () => {
    expect(defineConnection({ provider: "github", scopes: ["repo"] })).toEqual({
      provider: "github",
      kind: "oauth",
      scopes: ["repo"],
    })
  })

  it("encrypts secrets at rest, returns metadata only on save/list, and decrypts on get", async () => {
    const { data, store } = createMemoryStore()
    const vault = createConnectionVault(store, { prefix: "conn:" })

    const meta = await vault.save("usr_1", "github", {
      label: "Personal GitHub",
      accessToken: "gho_super_secret_access",
      refreshToken: "ghr_super_secret_refresh",
      scopes: ["repo", "read:user"],
      expiresAt: Date.now() + 60_000,
      metadata: { login: "mrkaashee" },
    })

    // Returned metadata must never include plaintext secrets
    expect(meta.hasAccessToken).toBe(true)
    expect(meta.hasRefreshToken).toBe(true)
    expect(meta.hasApiKey).toBe(false)
    expect(meta.metadata).toEqual({ login: "mrkaashee" })
    expect((meta as any).accessToken).toBeUndefined()

    // Stored record must contain encrypted v2 payloads, not plaintext
    const stored = data.get("conn:usr_1:github")
    expect(stored.accessTokenEnc).toMatch(/^enc:v2:/)
    expect(stored.refreshTokenEnc).toMatch(/^enc:v2:/)
    expect(stored.accessTokenEnc).not.toContain("gho_super_secret_access")

    // List returns metadata only
    const list = await vault.list("usr_1")
    expect(list).toHaveLength(1)
    expect(list[0]!.provider).toBe("github")
    expect((list[0] as any).accessToken).toBeUndefined()

    // Explicit get decrypts tokens
    const decrypted = await vault.get("usr_1", "github")
    expect(decrypted?.accessToken).toBe("gho_super_secret_access")
    expect(decrypted?.refreshToken).toBe("ghr_super_secret_refresh")
    expect(decrypted?.isExpired).toBe(false)

    // Remove clears the entry
    await vault.remove("usr_1", "github")
    expect(await vault.get("usr_1", "github")).toBeNull()
  })

  it("marks expired connections accurately", async () => {
    const { store } = createMemoryStore()
    const vault = createConnectionVault(store)

    await vault.save("usr_2", "slack", {
      accessToken: "xoxb-expired",
      expiresAt: Date.now() - 1000,
    })

    const conn = await vault.get("usr_2", "slack")
    expect(conn?.isExpired).toBe(true)
    expect(conn?.accessToken).toBe("xoxb-expired")
  })
})
