/**
 * @file Domains.ts Tier 2 Multi-Tenancy & Custom Domains — Custom Hostname lifecycle and
 *   verification. Backed by Cloudflare for SaaS (Custom Hostnames API) with zero-config local dev
 *   mock. Provides:
 *
 *   - registerCustomDomain(tenantId, domain, options?, event?)
 *   - verifyCustomDomain(domain, event?)
 *   - getCustomDomain(domain, event?)
 *   - listTenantDomains(tenantId, event?)
 *   - deleteCustomDomain(domain, event?)
 *   - getDomainCache(domain, event?) / setDomainCache(domain, tenantId, event?)
 */

import type { RequestEvent } from "nuxt/server"

import type {
  CustomDomainRecord,
  DomainStatus,
  DomainSslStatus,
  DomainVerificationRecord,
} from "../../../types"
import { getD1Binding } from "../../db"
import { getKVBinding } from "../../kv"
import { getNuxtFlareConfig } from "./config"
import { resolveTableName } from "./table-names"

function domainTbl(event?: RequestEvent): string {
  return resolveTableName("domain", event)
}

// ─── In-Memory Store (Dev & Fallback) ─────────────────────────────────────────

const MAX_DEV_DOMAIN_ENTRIES = 5000
const devDomainsStore = new Map<string, CustomDomainRecord>()
const devCache = new Map<string, { tenantId: string; expiresAt: number }>()

function setBoundedDomainStore(key: string, value: CustomDomainRecord): void {
  if (devDomainsStore.size >= MAX_DEV_DOMAIN_ENTRIES && !devDomainsStore.has(key)) {
    const oldest = devDomainsStore.keys().next().value
    if (oldest !== undefined) devDomainsStore.delete(oldest)
  }
  devDomainsStore.set(key, value)
}

function setBoundedDomainCache(key: string, value: { tenantId: string; expiresAt: number }): void {
  const now = Date.now()
  if (devCache.size >= MAX_DEV_DOMAIN_ENTRIES) {
    for (const [k, v] of devCache) {
      if (v.expiresAt <= now) devCache.delete(k)
    }
    if (devCache.size >= MAX_DEV_DOMAIN_ENTRIES && !devCache.has(key)) {
      const oldest = devCache.keys().next().value
      if (oldest !== undefined) devCache.delete(oldest)
    }
  }
  devCache.set(key, value)
}

async function domainDbRun(
  event: RequestEvent | undefined,
  sql: string,
  params: any[],
): Promise<void> {
  const ctxDb = (event as any)?.context?.db
  if (ctxDb?.run) {
    await ctxDb.run(sql, params)
    return
  }
  const bindingName = getMultitenantConfig(event).dbBinding || "DB"
  const d1 = getD1Binding(bindingName, event as any)
  await d1
    .prepare(sql)
    .bind(...params)
    .run()
}

async function domainDbAll(
  event: RequestEvent | undefined,
  sql: string,
  params: any[],
): Promise<any[]> {
  const ctxDb = (event as any)?.context?.db
  if (ctxDb?.all) {
    return (await ctxDb.all(sql, params)) || []
  }
  const bindingName = getMultitenantConfig(event).dbBinding || "DB"
  const d1 = getD1Binding(bindingName, event as any)
  const res = await d1
    .prepare(sql)
    .bind(...params)
    .all()
  return res?.results || []
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Normalizes a domain (lowercase, strip trailing dot, strip protocol/path). */
export function normalizeDomain(input: string): string {
  let domain = input.trim().toLowerCase()
  try {
    if (domain.includes("://")) {
      domain = new URL(domain).hostname
    }
  } catch {
    // ignore
  }
  return domain.replace(/\/.*$/, "").replace(/\.$/, "")
}

/** Basic hostname validation (FQDN check). */
export function isValidDomain(domain: string): boolean {
  if (!domain || domain.length > 253) return false
  const domainRegex = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i
  return domainRegex.test(domain)
}

/** Resolve multitenant runtime config. */
export function getMultitenantConfig(event?: RequestEvent): Record<string, any> {
  try {
    return getNuxtFlareConfig(event).multitenant || {}
  } catch {
    return {}
  }
}

// ─── Edge KV Cache Helpers ────────────────────────────────────────────────────

/** High-speed domain-to-tenant lookup (memory fallback -> KV). */
export async function getDomainCache(domain: string, event?: RequestEvent): Promise<string | null> {
  const norm = normalizeDomain(domain)
  const now = Date.now()

  // 1. Fast in-memory cache check
  const mem = devCache.get(norm)
  if (mem && mem.expiresAt > now) {
    return mem.tenantId
  }

  // 2. Cloudflare KV check
  try {
    const config = getMultitenantConfig(event)
    const bindingName = config.kvBinding || "KV"
    const kv = getKVBinding(bindingName, event as any)
    const val = await kv.get(`domain:${norm}`)
    if (typeof val === "string" && val) {
      setBoundedDomainCache(norm, { tenantId: val, expiresAt: now + 60_000 })
      return val
    }
  } catch {
    // KV not available — fallback to memory store
  }

  // 3. Fallback to in-memory store
  const record = devDomainsStore.get(norm)
  if (record && record.status === "active") {
    return record.tenantId
  }

  return null
}

/** Store domain-to-tenant mapping in KV and local cache. */
export async function setDomainCache(
  domain: string,
  tenantId: string,
  event?: RequestEvent,
  ttlSeconds = 86400,
): Promise<void> {
  const norm = normalizeDomain(domain)
  setBoundedDomainCache(norm, { tenantId, expiresAt: Date.now() + ttlSeconds * 1000 })

  try {
    const config = getMultitenantConfig(event)
    const bindingName = config.kvBinding || "KV"
    const kv = getKVBinding(bindingName, event as any)
    await kv.put(`domain:${norm}`, tenantId, { expirationTtl: ttlSeconds })
  } catch {
    // KV not available
  }
}

/** Remove domain-to-tenant mapping from KV and local cache. */
export async function removeDomainCache(domain: string, event?: RequestEvent): Promise<void> {
  const norm = normalizeDomain(domain)
  devCache.delete(norm)

  try {
    const config = getMultitenantConfig(event)
    const bindingName = config.kvBinding || "KV"
    const kv = getKVBinding(bindingName, event as any)
    await kv.delete(`domain:${norm}`)
  } catch {
    // KV not available
  }
}

// ─── Cloudflare for SaaS API Client ───────────────────────────────────────────

interface CloudflareHostnameResponse {
  id: string
  hostname: string
  status: string
  ssl?: {
    status: string
    validation_records?: Array<{
      txt_name?: string
      txt_value?: string
      cname?: string
      cname_target?: string
    }>
  }
  ownership_verification?: {
    type: string
    name: string
    value: string
  }
  verification_errors?: string[]
}

async function callCloudflareHostnamesApi(
  endpoint: string,
  method: "GET" | "POST" | "DELETE",
  body?: any,
  config?: Record<string, any>,
): Promise<any> {
  const zoneId = config?.zoneId || process.env.CLOUDFLARE_ZONE_ID || process.env.CF_ZONE_ID
  const apiToken = config?.apiToken || process.env.CLOUDFLARE_API_TOKEN || process.env.CF_API_TOKEN

  if (!zoneId || !apiToken) {
    return null // Signal dev mock mode
  }

  const url = `https://api.cloudflare.com/client/v4/zones/${zoneId}/custom_hostnames${endpoint}`
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiToken}`,
    "Content-Type": "application/json",
  }

  const reqInit: RequestInit = {
    method,
    headers,
    signal: AbortSignal.timeout(10000),
  }
  if (method !== "GET" && body) {
    reqInit.body = JSON.stringify(body)
  }

  const res = await fetch(url, reqInit)

  const json = (await res.json().catch(() => ({}))) as {
    success?: boolean
    result?: any
    errors?: Array<{ message: string }>
  }

  if (!res.ok || json.success === false) {
    const err = json.errors?.[0]?.message || `Cloudflare API error ${res.status}`
    throw new Error(`[flare/domains] ${err}`)
  }

  return json.result
}

// ─── Domain Management API ───────────────────────────────────────────────────

export interface RegisterDomainOptions {
  /** CNAME target override (e.g. "cname.nuxtflare.dev"). */
  cnameTarget?: string
}

/**
 * Register a new custom domain for a tenant. Calls Cloudflare for SaaS Custom Hostnames API to
 * provision hostname & SSL certificate. Falls back to simulation in dev without Cloudflare
 * credentials.
 */
export async function registerCustomDomain(
  tenantId: string,
  rawDomain: string,
  options: RegisterDomainOptions = {},
  event?: RequestEvent,
): Promise<CustomDomainRecord> {
  const domain = normalizeDomain(rawDomain)
  if (!isValidDomain(domain)) {
    throw new Error(`[flare/domains] Invalid domain name "${rawDomain}".`)
  }

  const config = getMultitenantConfig(event)
  const cnameTarget = options.cnameTarget || config.cnameTarget || "cname.nuxtflare.dev"

  // Prevent hijacking platform domains: cannot register rootDomain or any of its subdomains
  const rawRootDomains = config.rootDomains || []
  const rootDomains = (Array.isArray(rawRootDomains) ? rawRootDomains : [rawRootDomains])
    .filter(Boolean)
    .map((d: string) => d.toLowerCase().trim())

  for (const root of rootDomains) {
    if (domain === root || domain.endsWith(`.${root}`)) {
      throw new Error(
        `[flare/domains] Domain "${domain}" cannot be registered as a custom domain because it is a subdomain of platform root domain "${root}".`,
      )
    }
  }

  // Check if domain is already registered
  const existing = await getCustomDomain(domain, event)
  if (existing) {
    throw new Error(`[flare/domains] Domain "${domain}" is already registered.`)
  }

  let cfResult: CloudflareHostnameResponse | null = null
  try {
    cfResult = await callCloudflareHostnamesApi(
      "",
      "POST",
      {
        hostname: domain,
        ssl: {
          method: "http",
          type: "dv",
          settings: { min_tls_version: "1.2" },
        },
      },
      config,
    )
  } catch (err: any) {
    if (!import.meta.dev) throw err
    // In dev, silently fall through to mock
  }

  const verificationRecords: DomainVerificationRecord[] = []

  // 1. CNAME instruction for routing traffic
  verificationRecords.push({
    type: "cname",
    name: domain,
    value: cnameTarget,
    target: cnameTarget,
  })

  // 2. Ownership / SSL verification records from Cloudflare
  if (cfResult?.ownership_verification) {
    verificationRecords.push({
      type: "txt",
      name: cfResult.ownership_verification.name,
      value: cfResult.ownership_verification.value,
    })
  } else if (!cfResult) {
    // Dev mock verification record using cryptographically unpredictable token
    const tokenBytes = new Uint8Array(16)
    crypto.getRandomValues(tokenBytes)
    const tokenHex = Array.from(tokenBytes, (b) => b.toString(16).padStart(2, "0")).join("")
    verificationRecords.push({
      type: "txt",
      name: `_cf-custom-hostname.${domain}`,
      value: `flare-verify-${tokenHex}`,
    })
  }

  const now = Date.now()
  const randomSuffix = crypto.randomUUID().slice(0, 8)
  const record: CustomDomainRecord = {
    id: cfResult?.id || `dom_${now}_${randomSuffix}`,
    tenantId,
    domain,
    status: (cfResult?.status as DomainStatus) || "pending",
    sslStatus: (cfResult?.ssl?.status as DomainSslStatus) || "initializing",
    verificationRecords,
    cnameTarget,
    cloudflareHostnameId: cfResult?.id,
    createdAt: now,
    updatedAt: now,
  }

  // Persist to memory store
  setBoundedDomainStore(domain, record)

  // Try saving to D1 if db is available
  try {
    await domainDbRun(
      event,
      `INSERT OR REPLACE INTO ${domainTbl(event)}
       (id, tenant_id, domain, status, ssl_status, verification_type, verification_target, cloudflare_hostname_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.tenantId,
        record.domain,
        record.status,
        record.sslStatus,
        "cname",
        cnameTarget,
        record.cloudflareHostnameId || null,
        now,
        now,
      ],
    )
  } catch {
    // D1 table may not exist yet
  }

  return record
}

/** Verify and refresh status of a custom domain with Cloudflare. */
export async function verifyCustomDomain(
  rawDomain: string,
  event?: RequestEvent,
): Promise<CustomDomainRecord> {
  const domain = normalizeDomain(rawDomain)
  const record = await getCustomDomain(domain, event)
  if (!record) {
    throw new Error(`[flare/domains] Domain "${domain}" not found.`)
  }

  const config = getMultitenantConfig(event)
  let cfResult: CloudflareHostnameResponse | null = null

  if (record.cloudflareHostnameId) {
    try {
      cfResult = await callCloudflareHostnamesApi(
        `/${record.cloudflareHostnameId}`,
        "GET",
        undefined,
        config,
      )
    } catch {
      // ignore
    }
  }

  const now = Date.now()
  if (cfResult) {
    record.status = (cfResult.status as DomainStatus) || record.status
    record.sslStatus = (cfResult.ssl?.status as DomainSslStatus) || record.sslStatus
    record.errorMessage = cfResult.verification_errors?.[0]
  } else {
    // Dev mock: auto-verify on second check
    record.status = "active"
    record.sslStatus = "active"
  }
  record.updatedAt = now

  // If now active, populate edge lookup cache
  if (record.status === "active") {
    await setDomainCache(domain, record.tenantId, event)
  }

  setBoundedDomainStore(domain, record)

  // Try updating in D1
  try {
    await domainDbRun(
      event,
      `UPDATE ${domainTbl(event)} SET status = ?, ssl_status = ?, updated_at = ? WHERE domain = ?`,
      [record.status, record.sslStatus, now, domain],
    )
  } catch {
    // ignore
  }

  return record
}

/** Retrieve custom domain record by domain name. */
export async function getCustomDomain(
  rawDomain: string,
  event?: RequestEvent,
): Promise<CustomDomainRecord | null> {
  const domain = normalizeDomain(rawDomain)

  // Check in-memory store
  if (devDomainsStore.has(domain)) {
    return devDomainsStore.get(domain)!
  }

  // Check D1 database
  try {
    const rows = await domainDbAll(
      event,
      `SELECT * FROM ${domainTbl(event)} WHERE domain = ? LIMIT 1`,
      [domain],
    )
    if (rows?.[0]) {
      const row = rows[0]
      const rec: CustomDomainRecord = {
        id: row.id,
        tenantId: row.tenant_id,
        domain: row.domain,
        status: row.status as DomainStatus,
        sslStatus: row.ssl_status as DomainSslStatus,
        cnameTarget: row.verification_target,
        cloudflareHostnameId: row.cloudflare_hostname_id,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }
      setBoundedDomainStore(domain, rec)
      return rec
    }
  } catch {
    // ignore
  }

  return null
}

/** List all custom domains registered for a tenant. */
export async function listTenantDomains(
  tenantId: string,
  event?: RequestEvent,
): Promise<CustomDomainRecord[]> {
  const results: CustomDomainRecord[] = []

  // Collect from in-memory store
  for (const rec of devDomainsStore.values()) {
    if (rec.tenantId === tenantId) {
      results.push(rec)
    }
  }

  // Also query D1 if available
  try {
    const rows = await domainDbAll(
      event,
      `SELECT * FROM ${domainTbl(event)} WHERE tenant_id = ? ORDER BY created_at DESC`,
      [tenantId],
    )
    for (const row of rows || []) {
      if (!results.some((r) => r.domain === row.domain)) {
        results.push({
          id: row.id,
          tenantId: row.tenant_id,
          domain: row.domain,
          status: row.status as DomainStatus,
          sslStatus: row.ssl_status as DomainSslStatus,
          cnameTarget: row.verification_target,
          cloudflareHostnameId: row.cloudflare_hostname_id,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        })
      }
    }
  } catch {
    // ignore
  }

  return results
}

/** Delete a custom domain from Cloudflare and edge cache. */
export async function deleteCustomDomain(
  rawDomain: string,
  event?: RequestEvent,
): Promise<{ success: boolean }> {
  const domain = normalizeDomain(rawDomain)
  const record = await getCustomDomain(domain, event)
  const config = getMultitenantConfig(event)

  if (record?.cloudflareHostnameId) {
    try {
      await callCloudflareHostnamesApi(
        `/${record.cloudflareHostnameId}`,
        "DELETE",
        undefined,
        config,
      )
    } catch {
      // ignore
    }
  }

  // Remove from memory store & edge cache
  devDomainsStore.delete(domain)
  await removeDomainCache(domain, event)

  // Remove from D1
  try {
    await domainDbRun(event, `DELETE FROM ${domainTbl(event)} WHERE domain = ?`, [domain])
  } catch {
    // ignore
  }

  return { success: true }
}
