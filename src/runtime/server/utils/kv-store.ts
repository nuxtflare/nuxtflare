/**
 * Shared in-memory KV store for local development and preview mode. Attached to globalThis to
 * ensure cross-chunk persistence in Nitro/Vite.
 */

export interface DevMockKvEntry {
  value: string
  expiration?: number
}

const GLOBAL_KV_KEY = "__flare_dev_mock_kv__"

export function getDevMockKvStore(): Map<string, DevMockKvEntry> {
  const g = globalThis as any
  if (!g[GLOBAL_KV_KEY]) {
    g[GLOBAL_KV_KEY] = new Map<string, DevMockKvEntry>([
      [
        "session:sess_usr_9921",
        {
          value: JSON.stringify({ userId: "usr_1", role: "admin" }),
          expiration: Math.floor(Date.now() / 1000) + 86400,
        },
      ],
      [
        "cache:swr:navigation",
        {
          value: JSON.stringify({ items: ["/docs", "/blog", "/pricing"] }),
          expiration: Math.floor(Date.now() / 1000) + 3600,
        },
      ],
      ["ratelimit:ip:127.0.0.1", { value: "14", expiration: Math.floor(Date.now() / 1000) + 42 }],
      [
        "domain:acme.nuxtflare.dev",
        { value: "tenant_acme_corp", expiration: Math.floor(Date.now() / 1000) + 86400 * 7 },
      ],
      [
        "domain:portal.example.com",
        { value: "tenant_acme_corp", expiration: Math.floor(Date.now() / 1000) + 86400 * 7 },
      ],
    ])
  }
  return g[GLOBAL_KV_KEY]
}
