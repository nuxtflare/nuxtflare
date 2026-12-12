import type { RequestEvent } from "nuxt/server"

import { decryptToken, encryptToken } from "./crypto"

export interface ConnectionDefinition {
  /** Provider identifier (e.g. `"github"`, `"slack"`, `"linear"`, `"openai"`). */
  provider: string
  /** Optional display label. */
  label?: string
  /** OAuth scopes requested for this connection. */
  scopes?: string[]
  /** Authentication mechanism stored in the vault. @default "oauth" */
  kind?: "oauth" | "api_key"
}

export interface SaveConnectionInput {
  label?: string
  accessToken?: string
  refreshToken?: string
  apiKey?: string
  scopes?: string[]
  /** Unix timestamp in milliseconds when the access token expires. */
  expiresAt?: number
  /** Non-secret metadata (e.g. external account ID, username, workspace name). */
  metadata?: Record<string, string | number | boolean | null>
}

export interface ConnectionMeta {
  userId: string
  provider: string
  label?: string
  scopes: string[]
  expiresAt?: number
  updatedAt: number
  hasAccessToken: boolean
  hasRefreshToken: boolean
  hasApiKey: boolean
  metadata?: Record<string, string | number | boolean | null>
}

export interface DecryptedConnection extends ConnectionMeta {
  accessToken?: string
  refreshToken?: string
  apiKey?: string
  isExpired: boolean
}

interface StoredConnectionRecord {
  userId: string
  provider: string
  label?: string
  scopes: string[]
  expiresAt?: number
  updatedAt: number
  accessTokenEnc?: string
  refreshTokenEnc?: string
  apiKeyEnc?: string
  metadata?: Record<string, string | number | boolean | null>
}

export interface ConnectionStore {
  get: (key: string) => Promise<StoredConnectionRecord | null>
  set: (key: string, value: StoredConnectionRecord) => Promise<void>
  delete: (key: string) => Promise<void>
  list: (prefix: string) => Promise<string[]>
}

export interface ConnectionVaultOptions {
  /** Key prefix used inside the underlying store. @default "conn:" */
  prefix?: string
  /** Optional Nitro/H3 request event for resolving `NUXT_SESSION_PASSWORD` / `NUXT_APP_SECRET`. */
  event?: RequestEvent
}

export interface ConnectionVault {
  save: (userId: string, provider: string, input: SaveConnectionInput) => Promise<ConnectionMeta>
  get: (userId: string, provider: string) => Promise<DecryptedConnection | null>
  list: (userId: string) => Promise<ConnectionMeta[]>
  remove: (userId: string, provider: string) => Promise<void>
}

const DEFAULT_PREFIX = "conn:"

/** Declares a third-party connection definition (OAuth grant or API key). */
export function defineConnection(config: ConnectionDefinition): ConnectionDefinition {
  return {
    kind: "oauth",
    scopes: [],
    ...config,
  }
}

function toMeta(record: StoredConnectionRecord): ConnectionMeta {
  return {
    userId: record.userId,
    provider: record.provider,
    label: record.label,
    scopes: record.scopes,
    expiresAt: record.expiresAt,
    updatedAt: record.updatedAt,
    hasAccessToken: Boolean(record.accessTokenEnc),
    hasRefreshToken: Boolean(record.refreshTokenEnc),
    hasApiKey: Boolean(record.apiKeyEnc),
    metadata: record.metadata,
  }
}

/**
 * Creates an encrypted per-user connection vault using AES-256-GCM (`encryptToken` /
 * `decryptToken`). Secrets are always encrypted at rest and never exposed in `save()` or `list()`
 * return values.
 */
export function createConnectionVault(
  store: ConnectionStore,
  options: ConnectionVaultOptions = {},
): ConnectionVault {
  const prefix = options.prefix ?? DEFAULT_PREFIX
  const event = options.event
  const keyFor = (userId: string, provider: string) => `${prefix}${userId}:${provider}`
  const userPrefix = (userId: string) => `${prefix}${userId}:`

  return {
    async save(userId, provider, input) {
      const [accessTokenEnc, refreshTokenEnc, apiKeyEnc] = await Promise.all([
        input.accessToken ? encryptToken(input.accessToken, event) : Promise.resolve(undefined),
        input.refreshToken ? encryptToken(input.refreshToken, event) : Promise.resolve(undefined),
        input.apiKey ? encryptToken(input.apiKey, event) : Promise.resolve(undefined),
      ])

      const record: StoredConnectionRecord = {
        userId,
        provider,
        label: input.label,
        scopes: input.scopes ?? [],
        expiresAt: input.expiresAt,
        updatedAt: Date.now(),
        accessTokenEnc,
        refreshTokenEnc,
        apiKeyEnc,
        metadata: input.metadata,
      }

      await store.set(keyFor(userId, provider), record)
      return toMeta(record)
    },

    async get(userId, provider) {
      const record = await store.get(keyFor(userId, provider))
      if (!record) return null

      const [accessToken, refreshToken, apiKey] = await Promise.all([
        record.accessTokenEnc ? decryptToken(record.accessTokenEnc, event) : Promise.resolve(""),
        record.refreshTokenEnc ? decryptToken(record.refreshTokenEnc, event) : Promise.resolve(""),
        record.apiKeyEnc ? decryptToken(record.apiKeyEnc, event) : Promise.resolve(""),
      ])

      return {
        ...toMeta(record),
        accessToken: accessToken || undefined,
        refreshToken: refreshToken || undefined,
        apiKey: apiKey || undefined,
        isExpired: record.expiresAt !== undefined ? Date.now() >= record.expiresAt : false,
      }
    },

    async list(userId) {
      const keys = await store.list(userPrefix(userId))
      const records = await Promise.all(keys.map((k) => store.get(k)))
      return records.filter((r): r is StoredConnectionRecord => r !== null).map(toMeta)
    },

    async remove(userId, provider) {
      await store.delete(keyFor(userId, provider))
    },
  }
}

/** Convenience wrapper that backs {@link createConnectionVault} with a NuxtFlare KV client. */
export function createKvConnectionVault(
  kvClient: {
    get: (key: string) => Promise<any>
    set: (key: string, value: any) => Promise<void>
    delete: (key: string) => Promise<void>
    list?: (options?: { prefix?: string }) => Promise<{ keys: Array<{ name: string }> }>
  },
  options: ConnectionVaultOptions = {},
): ConnectionVault {
  const store: ConnectionStore = {
    async get(key) {
      const val = await kvClient.get(key)
      return val && typeof val === "object" ? (val as StoredConnectionRecord) : null
    },
    async set(key, value) {
      await kvClient.set(key, value)
    },
    async delete(key) {
      await kvClient.delete(key)
    },
    async list(prefix) {
      if (!kvClient.list) return []
      const res = await kvClient.list({ prefix })
      return res.keys.map((k) => k.name)
    },
  }
  return createConnectionVault(store, options)
}
