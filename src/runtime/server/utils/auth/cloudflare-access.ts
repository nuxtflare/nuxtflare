import { createError, getRequestHeader, type RequestEvent } from "nuxt/server"

import type { CloudflareAccessClaims, CloudflareAccessVerifyOptions } from "../../../types/auth"
import { getNuxtFlareConfig } from "../config"

interface CachedJwks {
  keys: JsonWebKey[]
  expiresAt: number
}

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000
const jwksCache = new Map<string, CachedJwks>()

export function clearCloudflareAccessJwksCache(): void {
  jwksCache.clear()
}

function normalizeTeamDomain(teamDomain: string): string {
  const trimmed = teamDomain.trim().replace(/\/+$/, "")
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed
  }
  if (trimmed.includes(".")) {
    return `https://${trimmed}`
  }
  return `https://${trimmed}.cloudflareaccess.com`
}

function base64UrlToUint8Array(input: string): Uint8Array {
  const base64 = input.replace(/-/g, "+").replace(/_/g, "/")
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function decodeJwtPart<T = Record<string, unknown>>(part: string): T {
  const bytes = base64UrlToUint8Array(part)
  const json = new TextDecoder().decode(bytes)
  return JSON.parse(json) as T
}

async function fetchCloudflareAccessJwks(
  issuerUrl: string,
  forceRefresh = false,
): Promise<JsonWebKey[]> {
  const cached = jwksCache.get(issuerUrl)
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.keys
  }

  const certsUrl = `${issuerUrl}/cdn-cgi/access/certs`
  const res = await fetch(certsUrl, {
    headers: { Accept: "application/json" },
  })
  if (!res.ok) {
    throw new Error(
      `[flare:auth] Failed to fetch Cloudflare Access JWKS from ${certsUrl}: HTTP ${res.status}`,
    )
  }
  const data = (await res.json()) as { keys?: JsonWebKey[] }
  const keys = Array.isArray(data?.keys) ? data.keys : []
  if (keys.length === 0) {
    throw new Error(`[flare:auth] No JWKS keys returned from ${certsUrl}`)
  }

  jwksCache.set(issuerUrl, {
    keys,
    expiresAt: Date.now() + JWKS_CACHE_TTL_MS,
  })
  return keys
}

async function verifyRs256Signature(
  signingInput: string,
  signatureB64Url: string,
  jwk: JsonWebKey,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  )
  const data = new TextEncoder().encode(signingInput)
  const sig = base64UrlToUint8Array(signatureB64Url)
  return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig as unknown as BufferSource, data)
}

function parseCookieHeader(cookieHeader: string, name: string): string | null {
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=")
    if (idx === -1) continue
    const k = part.slice(0, idx).trim()
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim())
    }
  }
  return null
}

/**
 * Verifies a Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`) using Web Crypto RS256 and validates
 * `iss`, `aud`, `exp`, and `nbf`.
 */
export async function verifyCloudflareAccessJwt(
  token: string,
  options: CloudflareAccessVerifyOptions,
): Promise<CloudflareAccessClaims> {
  if (!token || typeof token !== "string") {
    throw new Error("[flare:auth] Missing Cloudflare Access JWT token.")
  }
  if (!options.teamDomain) {
    throw new Error("[flare:auth] Cloudflare Access `teamDomain` is required.")
  }
  if (!options.aud || (Array.isArray(options.aud) && options.aud.length === 0)) {
    throw new Error("[flare:auth] Cloudflare Access `aud` (Application Audience tag) is required.")
  }

  const parts = token.split(".")
  if (parts.length !== 3) {
    throw new Error("[flare:auth] Malformed Cloudflare Access JWT.")
  }

  const [headerB64, payloadB64, signatureB64] = parts as [string, string, string]
  const header = decodeJwtPart<{ alg?: string; kid?: string }>(headerB64)
  if (header.alg !== "RS256") {
    throw new Error(`[flare:auth] Unsupported Cloudflare Access JWT alg: ${header.alg}`)
  }

  const issuerUrl = normalizeTeamDomain(options.teamDomain)
  let keys = await fetchCloudflareAccessJwks(issuerUrl, false)
  let matchedKey = header.kid
    ? keys.find((k) => (k as JsonWebKey & { kid?: string }).kid === header.kid)
    : keys[0]

  // Support Cloudflare key rotation by refreshing JWKS once if kid isn't cached yet
  if (!matchedKey && header.kid) {
    keys = await fetchCloudflareAccessJwks(issuerUrl, true)
    matchedKey = keys.find((k) => (k as JsonWebKey & { kid?: string }).kid === header.kid)
  }

  if (!matchedKey) {
    throw new Error("[flare:auth] No matching Cloudflare Access signing key found.")
  }

  const validSig = await verifyRs256Signature(
    `${headerB64}.${payloadB64}`,
    signatureB64,
    matchedKey,
  )
  if (!validSig) {
    throw new Error("[flare:auth] Invalid Cloudflare Access JWT signature.")
  }

  const claims = decodeJwtPart<CloudflareAccessClaims>(payloadB64)
  const nowSec = Math.floor(Date.now() / 1000)
  const clockSkew = options.clockSkewSeconds ?? 30

  if (typeof claims.exp !== "number" || claims.exp + clockSkew < nowSec) {
    throw new Error("[flare:auth] Cloudflare Access JWT has expired.")
  }
  if (typeof claims.nbf === "number" && claims.nbf - clockSkew > nowSec) {
    throw new Error("[flare:auth] Cloudflare Access JWT is not active yet.")
  }

  const claimIss = typeof claims.iss === "string" ? claims.iss.replace(/\/+$/, "") : ""
  if (claimIss !== issuerUrl) {
    throw new Error(
      `[flare:auth] Cloudflare Access JWT issuer mismatch: expected ${issuerUrl}, got ${claimIss}`,
    )
  }

  const allowedAuds = Array.isArray(options.aud) ? options.aud : [options.aud]
  const tokenAuds = Array.isArray(claims.aud)
    ? claims.aud
    : typeof claims.aud === "string"
      ? [claims.aud]
      : []
  if (!tokenAuds.some((a) => allowedAuds.includes(a))) {
    throw new Error("[flare:auth] Cloudflare Access JWT audience mismatch.")
  }

  return claims
}

function resolveAccessOptions(
  event: RequestEvent,
  overrides?: Partial<CloudflareAccessVerifyOptions>,
): CloudflareAccessVerifyOptions {
  const cfg = getNuxtFlareConfig(event) as {
    auth?: { cloudflareAccess?: Partial<CloudflareAccessVerifyOptions> }
  }
  const procEnv =
    (globalThis as unknown as { process?: { env?: Record<string, string> } }).process?.env || {}
  const evEnv =
    ((event as unknown as { context?: { cloudflare?: { env?: Record<string, string> } } }).context
      ?.cloudflare?.env as Record<string, string> | undefined) || {}

  const authCfg = cfg?.auth?.cloudflareAccess || {}
  const teamDomain =
    overrides?.teamDomain ||
    authCfg.teamDomain ||
    evEnv.CF_ACCESS_TEAM_DOMAIN ||
    procEnv.CF_ACCESS_TEAM_DOMAIN ||
    ""
  const aud = overrides?.aud || authCfg.aud || evEnv.CF_ACCESS_AUD || procEnv.CF_ACCESS_AUD || ""

  return {
    teamDomain,
    aud,
    allowedDomains: overrides?.allowedDomains ?? authCfg.allowedDomains,
    allowedEmails: overrides?.allowedEmails ?? authCfg.allowedEmails,
    clockSkewSeconds: overrides?.clockSkewSeconds ?? authCfg.clockSkewSeconds,
  }
}

/**
 * Extracts and verifies Cloudflare Access JWT claims from `Cf-Access-Jwt-Assertion` header (or
 * `CF_Authorization` cookie). Returns `null` if no assertion is present or verification fails.
 */
export async function getCloudflareAccessClaims(
  event: RequestEvent,
  overrides?: Partial<CloudflareAccessVerifyOptions>,
): Promise<CloudflareAccessClaims | null> {
  const headerToken = getRequestHeader(event, "cf-access-jwt-assertion")
  const cookieHeader = getRequestHeader(event, "cookie") || ""
  const token = headerToken || parseCookieHeader(cookieHeader, "CF_Authorization")
  if (!token) return null

  const opts = resolveAccessOptions(event, overrides)
  try {
    return await verifyCloudflareAccessJwt(token, opts)
  } catch {
    return null
  }
}

/**
 * Requires a valid Cloudflare Access JWT on the incoming request and optionally enforces
 * `allowedEmails` / `allowedDomains`. Throws 401 or 403 on failure.
 */
export async function requireCloudflareAccess(
  event: RequestEvent,
  overrides?: Partial<CloudflareAccessVerifyOptions>,
): Promise<CloudflareAccessClaims> {
  const headerToken = getRequestHeader(event, "cf-access-jwt-assertion")
  const cookieHeader = getRequestHeader(event, "cookie") || ""
  const token = headerToken || parseCookieHeader(cookieHeader, "CF_Authorization")
  if (!token) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Missing Cloudflare Access JWT assertion.",
    })
  }

  const opts = resolveAccessOptions(event, overrides)
  let claims: CloudflareAccessClaims
  try {
    claims = await verifyCloudflareAccessJwt(token, opts)
  } catch (err) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: err instanceof Error ? err.message : "Invalid Cloudflare Access JWT.",
    })
  }

  const email = (claims.email || "").toLowerCase()
  if (opts.allowedEmails && opts.allowedEmails.length > 0) {
    const allowed = opts.allowedEmails.map((e) => e.toLowerCase())
    if (!email || !allowed.includes(email)) {
      throw createError({
        statusCode: 403,
        statusMessage: "Forbidden",
        message: "Email is not authorized by Cloudflare Access policy.",
      })
    }
  }

  if (opts.allowedDomains && opts.allowedDomains.length > 0) {
    const domain = email.split("@")[1] || ""
    const allowed = opts.allowedDomains.map((d) => d.toLowerCase())
    if (!domain || !allowed.includes(domain)) {
      throw createError({
        statusCode: 403,
        statusMessage: "Forbidden",
        message: "Email domain is not authorized by Cloudflare Access policy.",
      })
    }
  }

  return claims
}
