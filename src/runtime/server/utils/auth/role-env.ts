import type { RequestEvent } from "nuxt/server"

/**
 * NuxtFlare role hierarchy — lightweight module with zero crypto or DB dependencies so it can be
 * safely imported by rbac.ts and other utils without bloating every bundle.
 */
export type NuxtFlareRole = "super" | "admin" | "moderator" | "developer" | "user"

function parseEmailList(raw?: string): string[] {
  if (!raw || typeof raw !== "string") return []
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

/**
 * Resolves the configured role for an email address from environment variables:
 *
 * - `FLARE_SUPER_EMAILS` → 'super'
 * - `FLARE_ADMIN_EMAILS` → 'admin'
 * - `FLARE_MODERATOR_EMAILS` → 'moderator'
 * - `FLARE_DEVELOPER_EMAILS` → 'developer'
 * - Default → 'user'
 *
 * Checks both Cloudflare Worker env (via event context or globalThis) and process.env. Supports
 * both `(event, email)` and `(email, event?)` argument orders.
 */
export function getRoleFromEnv(event: RequestEvent, email: string): NuxtFlareRole
export function getRoleFromEnv(email: string, event?: RequestEvent): NuxtFlareRole
export function getRoleFromEnv(arg1: any, arg2?: any): NuxtFlareRole {
  let event: RequestEvent | undefined
  let email: string

  if (typeof arg1 === "string") {
    email = arg1
    event = arg2
  } else {
    event = arg1
    email = typeof arg2 === "string" ? arg2 : ""
  }

  const normalizedEmail = (email || "").trim().toLowerCase()
  if (!normalizedEmail) return "user"

  const cfEnv = (event as any)?.context?.cloudflare?.env || (globalThis as any).__flare_env__ || {}
  const getVal = (key: string): string => {
    if (cfEnv[key] !== undefined && cfEnv[key] !== null) return String(cfEnv[key])
    if (typeof process !== "undefined" && process?.env && process.env[key] !== undefined) {
      return String(process.env[key])
    }
    return ""
  }

  const superEmails = parseEmailList(getVal("FLARE_SUPER_EMAILS"))
  if (superEmails.includes(normalizedEmail)) return "super"

  const adminEmails = parseEmailList(getVal("FLARE_ADMIN_EMAILS"))
  if (adminEmails.includes(normalizedEmail)) return "admin"

  const moderatorEmails = parseEmailList(getVal("FLARE_MODERATOR_EMAILS"))
  if (moderatorEmails.includes(normalizedEmail)) return "moderator"

  const developerEmails = parseEmailList(getVal("FLARE_DEVELOPER_EMAILS"))
  if (developerEmails.includes(normalizedEmail)) return "developer"

  return "user"
}
