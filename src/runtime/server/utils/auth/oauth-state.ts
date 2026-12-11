import { createError, deleteCookie, getCookie, setCookie, type RequestEvent } from "nuxt/server"

import { getKVBinding } from "../../../kv"
import { timingSafeEqualString } from "../crypto"
import { getRoleFromEnv, type NuxtFlareRole } from "./role-env"

export interface OAuthStateOptions {
  ttlSeconds?: number
  cookieName?: string
}

/**
 * Generates a one-time OAuth CSRF state, binds it to an `httpOnly` browser cookie, and persists it
 * in Cloudflare KV with a TTL (default 600s).
 */
export async function beginOAuthState(
  event: RequestEvent,
  provider: string,
  opts: OAuthStateOptions = {},
): Promise<string> {
  const ttlSeconds = opts.ttlSeconds ?? 600
  const cookieName = opts.cookieName ?? `${provider}_oauth_state`
  const state = crypto.randomUUID()

  setCookie(event, cookieName, state, {
    httpOnly: true,
    secure: !import.meta.dev,
    sameSite: "lax",
    maxAge: ttlSeconds,
    path: "/",
  })

  const kvBinding = getKVBinding()
  if (!kvBinding) {
    throw createError({
      statusCode: 500,
      statusMessage: "Internal Server Error",
      message: "KV binding is unavailable for OAuth state storage.",
    })
  }

  await kvBinding.put(`oauth:state:${provider}:${state}`, "1", {
    expirationTtl: ttlSeconds,
  })

  return state
}

/**
 * Verifies the OAuth `state` against both the browser's `httpOnly` cookie and KV, deleting both
 * immediately to prevent login CSRF and state replay.
 */
export async function consumeOAuthState(
  event: RequestEvent,
  provider: string,
  state: string | undefined,
  opts: Pick<OAuthStateOptions, "cookieName"> = {},
): Promise<boolean> {
  const cookieName = opts.cookieName ?? `${provider}_oauth_state`
  const cookieState = getCookie(event, cookieName)
  deleteCookie(event, cookieName, { path: "/" })

  if (!state || !cookieState || !timingSafeEqualString(cookieState, state)) {
    return false
  }

  const kvBinding = getKVBinding()
  if (!kvBinding) return false

  const kvKey = `oauth:state:${provider}:${state}`
  const stored = await kvBinding.get(kvKey).catch(() => null)
  if (!stored) return false

  await kvBinding.delete(kvKey).catch(() => {})
  return true
}

export interface UpsertOAuthUserInput {
  id: string
  email: string
  name: string
  image?: string | null
  emailVerified?: boolean
}

export interface UpsertedOAuthUser {
  id: string
  email: string
  name: string
  image: string | null
  emailVerified: boolean
  role: NuxtFlareRole
  isSuperAdmin: boolean
}

/**
 * Normalizes email, resolves role via `getRoleFromEnv` (only when verified), and upserts the user
 * row in D1 (`user` table).
 */
export async function upsertOAuthUser(
  event: RequestEvent,
  input: UpsertOAuthUserInput,
): Promise<UpsertedOAuthUser> {
  const email = input.email.trim().toLowerCase()
  const emailVerified = input.emailVerified !== false
  const role: NuxtFlareRole = emailVerified ? getRoleFromEnv(event, email) : "user"
  const isSuperAdmin = role === "super"
  const image = input.image ?? null

  const dbGlobal = (globalThis as any).db
  const schemaGlobal = (globalThis as any).schema
  if (dbGlobal && schemaGlobal?.user) {
    await dbGlobal
      .insert(schemaGlobal.user)
      .values({
        id: input.id,
        name: input.name,
        email,
        emailVerified,
        image,
        role,
      })
      .onConflictDoUpdate({
        target: schemaGlobal.user.email,
        set: {
          name: input.name,
          emailVerified,
          image,
          role,
        },
      })
  }

  return {
    id: input.id,
    email,
    name: input.name,
    image,
    emailVerified,
    role,
    isSuperAdmin,
  }
}
