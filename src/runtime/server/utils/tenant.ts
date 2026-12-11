/**
 * @file Tenant.ts Tier 2 Multi-Tenancy — Edge Tenant resolution and context management. Provides:
 *
 *   - resolveTenant(event) — resolution cascade (header → subdomain → custom domain cache → D1)
 *   - getTenant(event) — returns current tenant or null
 *   - useTenant(event) — returns current tenant or throws 404
 *   - setTenant(event, tenant) — assigns tenant to H3 context
 *   - getTenantBySlug(slug, event?)
 *   - getTenantById(id, event?)
 */

import { createError, getRequestHeader } from "nuxt/server"
import type { RequestEvent } from "nuxt/server"

import type { TenantRecord } from "../../../types"
import { getD1Binding } from "../../db"
import { getDomainCache, getMultitenantConfig, normalizeDomain } from "./domains"
import { resolveTableName } from "./table-names"

function tenantTbl(event?: RequestEvent): string {
  return resolveTableName("tenant", event)
}

// ─── In-Memory Store (Dev & Fallback) ─────────────────────────────────────────

const devTenantsStore = new Map<string, TenantRecord>()

// Pre-seed a default tenant for dev convenience if needed
// Fix #9: Only seed in-memory store during development. In production any real tenant
// with slug "default" would be shadowed by this entry since the in-memory store is
// checked before D1 — gate it behind import.meta.dev.
if (import.meta.dev) {
  devTenantsStore.set("default", {
    id: "tenant_default",
    slug: "default",
    name: "Default Organization",
    plan: "pro",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  })
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const DEFAULT_RESERVED_SLUGS = [
  "admin",
  "api",
  "app",
  "auth",
  "dashboard",
  "mail",
  "static",
  "studio",
  "www",
]

/** Extract clean hostname without port. */
export function extractHostname(event: RequestEvent): string {
  let rawHost: string | string[] | undefined
  try {
    rawHost = getRequestHeader(event, "x-forwarded-host") || getRequestHeader(event, "host")
  } catch {}
  if (!rawHost) {
    const req = (event as any).node?.req
    rawHost = req?.headers?.["x-forwarded-host"] || req?.headers?.host || "localhost"
  }
  const host = Array.isArray(rawHost) ? rawHost[0] : rawHost || "localhost"
  return host.split(":")[0].toLowerCase().trim()
}

/** Check if host is a subdomain of rootDomains and return the subdomain slug. */
export function extractSubdomain(host: string, rootDomains: string[]): string | null {
  for (const root of rootDomains) {
    const cleanRoot = root.toLowerCase().trim()
    if (host === cleanRoot || host === `www.${cleanRoot}`) {
      return null
    }
    if (host.endsWith(`.${cleanRoot}`)) {
      const sub = host.slice(0, host.length - cleanRoot.length - 1)
      // Only single-level subdomains: e.g. "acme" in "acme.nuxtflare.dev"
      if (!sub.includes(".")) {
        return sub
      }
    }
  }
  return null
}

interface TenantDbAdapter {
  all: (sql: string, params?: unknown[]) => Promise<any[]>
  run: (sql: string, params?: unknown[]) => Promise<void>
}

function getTenantDb(event?: RequestEvent): TenantDbAdapter | null {
  const ctxDb = (event as any)?.context?.db
  if (ctxDb && typeof ctxDb.all === "function" && typeof ctxDb.run === "function") {
    return ctxDb as TenantDbAdapter
  }

  try {
    const bindingName = (globalThis as any).process?.env?.FLARE_DEFAULT_DB_BINDING || "DB"
    const d1 = getD1Binding(bindingName, event)
    return {
      async all(sql: string, params: unknown[] = []) {
        const stmt = d1.prepare(sql)
        const bound = params.length > 0 ? stmt.bind(...params) : stmt
        const res = await bound.all()
        return Array.isArray(res?.results) ? res.results : []
      },
      async run(sql: string, params: unknown[] = []) {
        const stmt = d1.prepare(sql)
        const bound = params.length > 0 ? stmt.bind(...params) : stmt
        await bound.run()
      },
    }
  } catch {
    return null
  }
}

function mapTenantRow(row: any): TenantRecord {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    plan: row.plan || "free",
    organizationId: row.organization_id || undefined,
    customDomain: row.custom_domain,
    logoUrl: row.logo_url,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function logUnexpectedTenantDbError(op: string, err: unknown) {
  const msg = String((err as any)?.message || err)
  if (!msg.toLowerCase().includes("no such table")) {
    console.warn(`[flare:tenant] ${op} failed:`, err)
  }
}

let tenantsMigrated = false
async function ensureTenantsTableMigrated(db: TenantDbAdapter | null, event?: RequestEvent) {
  if (tenantsMigrated || !db) return
  try {
    await db.run(`ALTER TABLE ${tenantTbl(event)} ADD COLUMN organization_id TEXT`)
    tenantsMigrated = true
  } catch (err: any) {
    const msg = String(err?.message || err).toLowerCase()
    if (msg.includes("duplicate column")) {
      tenantsMigrated = true
    } else if (!msg.includes("no such table")) {
      console.warn("[flare:tenant] ensureTenantsTableMigrated failed:", err)
    }
  }
}

// ─── Tenant Lookups ───────────────────────────────────────────────────────────

/**
 * Retrieve a tenant record by slug.
 *
 * @example
 *   ;```ts
 *   const tenant = await getTenantBySlug("acme", event)
 *   ```
 */
export async function getTenantBySlug(
  slug: string,
  event?: RequestEvent,
): Promise<TenantRecord | null> {
  const cleanSlug = slug.toLowerCase().trim()

  // 1. Check in-memory store
  for (const t of devTenantsStore.values()) {
    if (t.slug.toLowerCase() === cleanSlug) return t
  }

  // 2. Check D1 database
  try {
    const db = getTenantDb(event)
    if (db) {
      await ensureTenantsTableMigrated(db, event)
      const rows = await db.all(`SELECT * FROM ${tenantTbl(event)} WHERE slug = ? LIMIT 1`, [
        cleanSlug,
      ])
      if (rows?.[0]) {
        const rec = mapTenantRow(rows[0])
        devTenantsStore.set(rec.id, rec)
        return rec
      }
    }
  } catch (err) {
    logUnexpectedTenantDbError("getTenantBySlug", err)
  }

  return null
}

/** Retrieve a tenant record by ID. */
export async function getTenantById(
  id: string,
  event?: RequestEvent,
): Promise<TenantRecord | null> {
  if (devTenantsStore.has(id)) {
    return devTenantsStore.get(id)!
  }

  try {
    const db = getTenantDb(event)
    if (db) {
      await ensureTenantsTableMigrated(db, event)
      const rows = await db.all(`SELECT * FROM ${tenantTbl(event)} WHERE id = ? LIMIT 1`, [id])
      if (rows?.[0]) {
        const rec = mapTenantRow(rows[0])
        devTenantsStore.set(rec.id, rec)
        return rec
      }
    }
  } catch (err) {
    logUnexpectedTenantDbError("getTenantById", err)
  }

  return null
}

/** Retrieve a tenant record linked to a given auth organization id. */
export async function getTenantByOrganization(
  orgId: string,
  event?: RequestEvent,
): Promise<TenantRecord | null> {
  if (!orgId) return null

  // 1. Check in-memory store
  for (const t of devTenantsStore.values()) {
    if (t.organizationId && t.organizationId === orgId) return t
  }

  // 2. Check D1 database
  try {
    const db = getTenantDb(event)
    if (db) {
      await ensureTenantsTableMigrated(db, event)
      const rows = await db.all(
        `SELECT * FROM ${tenantTbl(event)} WHERE organization_id = ? LIMIT 1`,
        [orgId],
      )
      if (rows?.[0]) {
        const rec = mapTenantRow(rows[0])
        devTenantsStore.set(rec.id, rec)
        return rec
      }
    }
  } catch (err) {
    logUnexpectedTenantDbError("getTenantByOrganization", err)
  }

  return null
}

/** Register or update a tenant in memory/DB. */
export async function saveTenant(
  tenant: TenantRecord,
  event?: RequestEvent,
): Promise<TenantRecord> {
  devTenantsStore.set(tenant.id, tenant)

  try {
    const db = getTenantDb(event)
    if (db) {
      await ensureTenantsTableMigrated(db, event)
      await db.run(
        `INSERT OR REPLACE INTO ${tenantTbl(event)}
         (id, slug, name, plan, organization_id, custom_domain, logo_url, metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tenant.id,
          tenant.slug,
          tenant.name,
          tenant.plan || "free",
          tenant.organizationId || null,
          tenant.customDomain || null,
          tenant.logoUrl || null,
          JSON.stringify(tenant.metadata || {}),
          tenant.createdAt,
          tenant.updatedAt,
        ],
      )
    }
  } catch (err) {
    logUnexpectedTenantDbError("saveTenant", err)
  }

  return tenant
}

/** List all registered tenants (DB with memory fallback). */
export async function listTenants(event?: RequestEvent): Promise<TenantRecord[]> {
  try {
    const db = getTenantDb(event)
    if (db) {
      await ensureTenantsTableMigrated(db, event)
      const rows = await db.all(`SELECT * FROM ${tenantTbl(event)} ORDER BY created_at DESC`)
      if (rows && rows.length > 0) {
        return rows.map(mapTenantRow)
      }
    }
  } catch (err) {
    logUnexpectedTenantDbError("listTenants", err)
  }

  // Ensure default tenant exists in dev store
  if (devTenantsStore.size === 0) {
    devTenantsStore.set("tenant_default", {
      id: "tenant_default",
      slug: "default",
      name: "Default Organization",
      plan: "pro",
      createdAt: Date.now() - 86400000 * 7,
      updatedAt: Date.now(),
    })
  }

  return Array.from(devTenantsStore.values())
}

// ─── Edge Resolution Cascade ──────────────────────────────────────────────────

/**
 * Resolves the active tenant for an incoming HTTP request. Cascade order:
 *
 * 1. Explicit header override (e.g. `x-tenant-id`)
 * 2. Subdomain check against configured `rootDomains`
 * 3. Custom domain edge cache (Cloudflare KV lookup: `domain:<host>`)
 * 4. Direct database lookup (fallback)
 *
 * @example
 *   ;```ts
 *   const tenant = await resolveTenant(event)
 *   ```
 */
export async function resolveTenant(event: RequestEvent): Promise<TenantRecord | null> {
  const req = (event as any).node?.req
  const headers = req?.headers || {}
  const config = getMultitenantConfig(event)

  // 1. Header Override (useful in API calls, test runners, local development)
  // Gated in production to prevent untrusted clients from spoofing tenant context
  const isDev = import.meta.dev
  const allowHeader = isDev || Boolean(config.allowHeaderOverrideInProduction)
  if (allowHeader) {
    const headerName = (config.headerName || "x-tenant-id").toLowerCase()
    let headerVal: string | undefined
    try {
      headerVal = getRequestHeader(event, headerName)
    } catch {}
    if (!headerVal) {
      headerVal = headers[headerName]
    }
    if (headerVal && typeof headerVal === "string") {
      const fromId = await getTenantById(headerVal, event)
      if (fromId) {
        setTenant(event, fromId)
        return fromId
      }
      const fromSlug = await getTenantBySlug(headerVal, event)
      if (fromSlug) {
        setTenant(event, fromSlug)
        return fromSlug
      }
    }
  }

  const host = extractHostname(event)

  // 2. Subdomain of configured root domains (e.g. acme.nuxtflare.dev)
  const rawRootDomains = config.rootDomains || []
  const rootDomains = (Array.isArray(rawRootDomains) ? rawRootDomains : [rawRootDomains]).filter(
    Boolean,
  )
  const reservedSlugs = config.reservedSlugs || DEFAULT_RESERVED_SLUGS

  const sub = extractSubdomain(host, rootDomains)
  if (sub && !reservedSlugs.includes(sub)) {
    const tenant = await getTenantBySlug(sub, event)
    if (tenant) {
      setTenant(event, tenant)
      return tenant
    }
  }

  // 3. Custom Domain Lookup via Cloudflare KV / edge cache
  const normHost = normalizeDomain(host)
  const cachedTenantId = await getDomainCache(normHost, event)
  if (cachedTenantId) {
    const tenant = await getTenantById(cachedTenantId, event)
    if (tenant) {
      setTenant(event, tenant)
      return tenant
    }
  }

  // 4. In dev mode without configured domains, return the default tenant
  // Fix: Use import.meta.dev (Nitro build-time constant) instead of NODE_ENV which is
  // unset on Cloudflare Workers and would evaluate `undefined !== "production"` → true.
  if (import.meta.dev && host === "localhost") {
    const def = devTenantsStore.get("tenant_default") || null
    if (def) {
      setTenant(event, def)
      return def
    }
  }

  return null
}

/** Assign tenant to request context. */
export function setTenant(event: RequestEvent, tenant: TenantRecord): void {
  if (!(event as any).context) {
    ;(event as any).context = {}
  }
  ;(event as any).context.tenant = tenant
}

/**
 * Retrieve the resolved tenant for the current request context. Returns `null` if no tenant was
 * matched.
 *
 * @example
 *   ;```ts
 *   const tenant = getTenant(event)
 *   ```
 */
export function getTenant(event: RequestEvent): TenantRecord | null {
  return (event as any)?.context?.tenant || null
}

/**
 * Retrieve the active tenant or throw a 404 HTTP error.
 *
 * @example
 *   ;```ts
 *   const tenant = useTenant(event)
 *   ```
 */
export function useTenant(event: RequestEvent): TenantRecord {
  const tenant = getTenant(event)
  if (!tenant) {
    throw createError({
      statusCode: 404,
      statusMessage: "Tenant Not Found",
      message: "The requested tenant organization could not be found for this domain.",
    })
  }
  return tenant
}
