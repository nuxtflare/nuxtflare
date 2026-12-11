import { createError, type RequestEvent } from "nuxt/server"

// Re-export from role-env so importers of auth.ts still get NuxtFlareRole/getRoleFromEnv.
export { type NuxtFlareRole, getRoleFromEnv } from "./role-env"
import type { NuxtFlareUser, NuxtFlareSession } from "../../../types/auth"
import { getSessionSecret } from "../config"
import { resolveTableName, resolveIndexName } from "../table-names"
import { resolveAuthTableName, type AuthTableOverrideOptions } from "./auth-schema-resolver"
import { detectHashType, verifyLegacyPassword } from "./legacy-hash"
import { type NuxtFlareRole, getRoleFromEnv } from "./role-env"
import { getAuthSession } from "./session"

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100_000, hash: "SHA-256" },
    key,
    256,
  )
  const toHex = (b: Uint8Array) =>
    Array.from(b)
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("")
  return `pbkdf2:${toHex(salt)}:${toHex(new Uint8Array(bits))}`
}

async function verifyPassword({
  hash,
  password,
}: {
  hash: string
  password: string
}): Promise<boolean> {
  if (hash.startsWith("pbkdf2:")) {
    const [, saltHex, expectedHex] = hash.split(":")
    if (!saltHex || !expectedHex) return false
    const salt = new Uint8Array(saltHex.match(/.{2}/g)?.map((b) => Number.parseInt(b, 16)) ?? [])
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    )
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations: 100_000, hash: "SHA-256" },
      key,
      256,
    )
    const actualHex = Array.from(new Uint8Array(bits))
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("")
    return actualHex === expectedHex
  }
  const legacyType = detectHashType(hash)
  if (legacyType !== "unknown") {
    const { valid } = await verifyLegacyPassword(password, hash)
    return valid
  }
  return false
}

/** Returns a Cloudflare-native NuxtFlare auth instance. */
export function defineServerAuth(event?: RequestEvent) {
  return {
    api: {
      getSession: async () => (event ? await getAuthSession(event).catch(() => null) : null),
    },
    hashPassword,
    verifyPassword,
    secret: getSessionSecret(event),
  }
}

/** Fetches the current session from NuxtFlare's sealed-cookie session on the server. */
export async function getServerSession(
  event: RequestEvent,
  options?: AuthTableOverrideOptions,
): Promise<NuxtFlareSession | null> {
  const session = await getAuthSession(event, options).catch(() => null)
  return session?.user ? (session as NuxtFlareSession) : null
}

/**
 * Enforces authenticated server session. Throws HTTP 401 if user is unauthenticated.
 *
 * @example
 *   ;```ts
 *   const session = await requireServerSession(event)
 *   // session.user is guaranteed to exist
 *   ```
 */
export async function requireServerSession(
  event: RequestEvent,
  options?: AuthTableOverrideOptions,
): Promise<NuxtFlareSession> {
  const session = await getServerSession(event, options)
  if (!session?.user) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Authentication required",
    })
  }
  return session
}

import { getD1Binding } from "../../../db"
import { getNuxtFlareConfig } from "../config"
import { encryptToken } from "../crypto"
import { ensureRbacTables } from "./rbac"
import { createDeviceSession, setAuthSession, revokeAllDeviceSessions } from "./session"

const ensureAuthTablesPromises = new Map<string, Promise<void>>()

/** Ensures auth core tables (user, account, session, verification, etc.) exist in D1. */
export async function ensureAuthTables(d1: any, event?: RequestEvent): Promise<void> {
  const userTbl = resolveTableName("user", event)
  const accountTbl = resolveTableName("account", event)
  const sessionTbl = resolveTableName("session", event)
  const verificationTbl = resolveTableName("verification", event)
  const twoFactorTbl = resolveTableName("two_factor", event)
  const passkeyTbl = resolveTableName("passkey", event)
  const organizationTbl = resolveTableName("organization", event)
  const memberTbl = resolveTableName("member", event)
  const invitationTbl = resolveTableName("invitation", event)
  const apiTokenTbl = resolveTableName("api_token", event)
  const ssoConnectionTbl = resolveTableName("sso_connection", event)
  const auditLogTbl = resolveTableName("audit_log", event)

  const cacheKey = [
    userTbl,
    accountTbl,
    sessionTbl,
    verificationTbl,
    twoFactorTbl,
    passkeyTbl,
    organizationTbl,
    memberTbl,
    invitationTbl,
    apiTokenTbl,
    ssoConnectionTbl,
    auditLogTbl,
  ].join("|")

  let pending = ensureAuthTablesPromises.get(cacheKey)
  if (!pending) {
    pending = (async () => {
      await d1.batch([
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${userTbl} (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            email_verified INTEGER NOT NULL DEFAULT 0,
            image TEXT,
            role TEXT DEFAULT 'user',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${accountTbl} (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            provider_id TEXT NOT NULL,
            user_id TEXT NOT NULL REFERENCES ${userTbl}(id) ON DELETE CASCADE,
            access_token TEXT,
            refresh_token TEXT,
            id_token TEXT,
            access_token_expires_at INTEGER,
            refresh_token_expires_at INTEGER,
            scope TEXT,
            password TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${sessionTbl} (
            id TEXT PRIMARY KEY,
            expires_at INTEGER NOT NULL,
            token TEXT NOT NULL UNIQUE,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            client_type TEXT DEFAULT 'web',
            ip_address TEXT,
            user_agent TEXT,
            user_id TEXT NOT NULL REFERENCES ${userTbl}(id) ON DELETE CASCADE
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${verificationTbl} (
            id TEXT PRIMARY KEY,
            identifier TEXT NOT NULL,
            value TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            created_at INTEGER,
            updated_at INTEGER
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${twoFactorTbl} (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL UNIQUE REFERENCES ${userTbl}(id) ON DELETE CASCADE,
            secret TEXT NOT NULL,
            backup_codes TEXT NOT NULL,
            enabled INTEGER DEFAULT 1,
            created_at INTEGER NOT NULL
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${passkeyTbl} (
            id TEXT PRIMARY KEY,
            name TEXT,
            public_key BLOB NOT NULL,
            user_id TEXT NOT NULL REFERENCES ${userTbl}(id) ON DELETE CASCADE,
            credential_id TEXT NOT NULL UNIQUE,
            counter INTEGER NOT NULL DEFAULT 0,
            device_type TEXT,
            backed_up INTEGER DEFAULT 0,
            transports TEXT,
            created_at INTEGER NOT NULL
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${organizationTbl} (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            slug TEXT NOT NULL UNIQUE,
            logo TEXT,
            metadata TEXT,
            mfa_required INTEGER DEFAULT 0,
            created_at INTEGER NOT NULL
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${memberTbl} (
            id TEXT PRIMARY KEY,
            organization_id TEXT NOT NULL REFERENCES ${organizationTbl}(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES ${userTbl}(id) ON DELETE CASCADE,
            role TEXT NOT NULL DEFAULT 'member',
            created_at INTEGER NOT NULL,
            UNIQUE(organization_id, user_id)
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${invitationTbl} (
            id TEXT PRIMARY KEY,
            organization_id TEXT NOT NULL REFERENCES ${organizationTbl}(id) ON DELETE CASCADE,
            email TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'member',
            token_hash TEXT NOT NULL,
            status TEXT DEFAULT 'pending',
            expires_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${apiTokenTbl} (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES ${userTbl}(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            token_hash TEXT NOT NULL,
            scopes TEXT DEFAULT '["*"]',
            last_used_at INTEGER,
            expires_at INTEGER,
            created_at INTEGER NOT NULL
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${ssoConnectionTbl} (
            id TEXT PRIMARY KEY,
            organization_id TEXT REFERENCES ${organizationTbl}(id) ON DELETE CASCADE,
            provider_type TEXT NOT NULL,
            name TEXT NOT NULL,
            domain TEXT,
            client_id TEXT,
            client_secret TEXT,
            issuer TEXT,
            sso_url TEXT,
            token_url TEXT,
            userinfo_url TEXT,
            cert TEXT,
            enabled INTEGER DEFAULT 1,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          )
        `),
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${auditLogTbl} (
            id TEXT PRIMARY KEY,
            user_id TEXT,
            action TEXT NOT NULL,
            target_type TEXT,
            target_id TEXT,
            details TEXT,
            ip_address TEXT,
            user_agent TEXT,
            created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
            updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
          )
        `),
        // Secondary indexes for hot paths
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(sessionTbl, "user_id")} ON ${sessionTbl}(user_id)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(sessionTbl, "token")} ON ${sessionTbl}(token)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(sessionTbl, "expires_at")} ON ${sessionTbl}(expires_at)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(accountTbl, "user_id")} ON ${accountTbl}(user_id)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(memberTbl, "user_id")} ON ${memberTbl}(user_id)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(memberTbl, "org_id")} ON ${memberTbl}(organization_id)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(apiTokenTbl, "user_id")} ON ${apiTokenTbl}(user_id)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(auditLogTbl, "user_id")} ON ${auditLogTbl}(user_id)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(auditLogTbl, "action")} ON ${auditLogTbl}(action)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(auditLogTbl, "target")} ON ${auditLogTbl}(target_type, target_id)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(auditLogTbl, "created_at")} ON ${auditLogTbl}(created_at)`,
        ),
      ])

      // Ensure extended user columns exist if user table was created earlier or externally
      const userColumns = [
        `ALTER TABLE ${userTbl} ADD COLUMN username TEXT`,
        `ALTER TABLE ${userTbl} ADD COLUMN status TEXT DEFAULT 'active'`,
        `ALTER TABLE ${userTbl} ADD COLUMN bio TEXT`,
        `ALTER TABLE ${userTbl} ADD COLUMN website TEXT`,
        `ALTER TABLE ${userTbl} ADD COLUMN location TEXT`,
        `ALTER TABLE ${userTbl} ADD COLUMN social_links TEXT`,
        `ALTER TABLE ${userTbl} ADD COLUMN public_email TEXT`,
        `ALTER TABLE ${userTbl} ADD COLUMN avatar TEXT`,
        `ALTER TABLE ${userTbl} ADD COLUMN google_id TEXT`,
        `ALTER TABLE ${auditLogTbl} ADD COLUMN ip_address TEXT`,
        `ALTER TABLE ${auditLogTbl} ADD COLUMN user_agent TEXT`,
        `ALTER TABLE ${sessionTbl} ADD COLUMN client_type TEXT DEFAULT 'web'`,
      ]
      for (const alterSql of userColumns) {
        try {
          await d1.prepare(alterSql).run()
        } catch (err: any) {
          const msg = String(err?.message || err).toLowerCase()
          if (!msg.includes("duplicate column")) {
            throw err
          }
        }
      }
      await ensureRbacTables(d1, event).catch(() => {})
    })().catch((err) => {
      ensureAuthTablesPromises.delete(cacheKey)
      throw err
    })
    ensureAuthTablesPromises.set(cacheKey, pending)
  }

  return pending
}

export interface NormalizeOAuthProfileOptions {
  provider: string
  rawUser: any
  tokens: any
}

export function normalizeOAuthProfile({ provider, rawUser, tokens }: NormalizeOAuthProfileOptions) {
  let email = rawUser.email || null
  let name = rawUser.name || rawUser.login || rawUser.username || null
  let avatarUrl =
    rawUser.avatar_url ||
    rawUser.picture ||
    (rawUser.avatar
      ? `https://cdn.discordapp.com/avatars/${rawUser.id}/${rawUser.avatar}.png`
      : null)
  let providerAccountId = String(rawUser.id || rawUser.sub || "")
  let emailVerified = Boolean(rawUser.email_verified || rawUser.verified)

  if (provider === "github" && rawUser.email) {
    emailVerified = Boolean(rawUser.email_verified ?? true)
  }

  return {
    provider,
    providerAccountId,
    email,
    emailVerified,
    name,
    avatarUrl,
    tokens,
  }
}

export interface HandleOAuthSuccessOptions extends AuthTableOverrideOptions {
  event: RequestEvent
  provider: string
  user: any
  tokens: any
}

/**
 * Handles OAuth callback success:
 *
 * 1. Upserts user in D1 database
 * 2. Manages account linking according to security rules
 * 3. Triggers `flare:auth:oauth:success` Nitro hook
 * 4. Triggers `flare:auth:session:create` Nitro hook
 * 5. Issues secured session cookie
 */
export async function handleOAuthSuccess({
  event,
  provider,
  user: rawUser,
  tokens,
  ...tableOptions
}: HandleOAuthSuccessOptions): Promise<NuxtFlareSession> {
  const bindingName = (globalThis as any).process?.env?.FLARE_DEFAULT_DB_BINDING || "DB"
  let d1: any
  try {
    d1 = getD1Binding(bindingName, event)
    await ensureAuthTables(d1)
  } catch (err: any) {
    console.error("[flare:auth] Failed to initialize D1 auth tables:", err)
    throw createError({
      statusCode: 500,
      statusMessage: "Auth Database Unavailable",
      message: "[flare:auth] Failed to initialize D1 auth database",
      cause: err,
    })
  }

  const profile = normalizeOAuthProfile({ provider, rawUser, tokens })
  const authConfig = getNuxtFlareConfig(event).auth
  const linkAccounts = authConfig.linkAccounts !== false

  const now = Date.now()
  let dbUser: any = null
  let isNew = false

  if (d1 && profile.providerAccountId) {
    const userTbl = await resolveAuthTableName(event, "user", tableOptions)
    const accountTbl = await resolveAuthTableName(event, "account", tableOptions)

    // 1. Check if this account already exists in 'account' table
    const existingAccount = await d1
      .prepare(`SELECT * FROM ${accountTbl} WHERE provider_id = ? AND account_id = ? LIMIT 1`)
      .bind(provider, profile.providerAccountId)
      .first()

    const encryptedAccessToken = tokens?.access_token
      ? await encryptToken(tokens.access_token, event)
      : null
    const encryptedRefreshToken = tokens?.refresh_token
      ? await encryptToken(tokens.refresh_token, event)
      : null

    if (existingAccount) {
      // Existing linked account
      dbUser = await d1
        .prepare(`SELECT * FROM ${userTbl} WHERE id = ? LIMIT 1`)
        .bind(existingAccount.user_id)
        .first()

      if (dbUser) {
        // Update user and account tokens with AES-GCM encryption
        await d1
          .prepare(
            `UPDATE ${accountTbl} SET access_token = ?, refresh_token = ?, updated_at = ? WHERE id = ?`,
          )
          .bind(encryptedAccessToken, encryptedRefreshToken, now, existingAccount.id)
          .run()

        await d1
          .prepare(`UPDATE ${userTbl} SET updated_at = ? WHERE id = ?`)
          .bind(now, dbUser.id)
          .run()
      }
    }

    if (!dbUser && profile.email) {
      // 2. Check if a user with this email already exists in 'user' table
      const existingUser = await d1
        .prepare(`SELECT * FROM ${userTbl} WHERE email = ? LIMIT 1`)
        .bind(profile.email)
        .first()

      if (existingUser) {
        // Account linking check: dual-verified requirement
        const canLink =
          linkAccounts && Boolean(existingUser.email_verified) && Boolean(profile.emailVerified)

        if (canLink || !linkAccounts) {
          dbUser = existingUser
          // Create account link
          const accountId = crypto.randomUUID()
          await d1
            .prepare(`
              INSERT INTO ${accountTbl} (id, user_id, provider_id, account_id, access_token, refresh_token, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `)
            .bind(
              accountId,
              dbUser.id,
              provider,
              profile.providerAccountId,
              encryptedAccessToken,
              encryptedRefreshToken,
              now,
              now,
            )
            .run()
        }
      }
    }

    if (!dbUser) {
      // 3. Create new user and linked account atomically via d1.batch
      isNew = true
      const userId = crypto.randomUUID()
      const accountId = crypto.randomUUID()

      const userStmt = d1
        .prepare(`
          INSERT INTO ${userTbl} (id, email, email_verified, name, image, role, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'user', ?, ?)
        `)
        .bind(
          userId,
          profile.email || `${provider}_${profile.providerAccountId}@flare.local`,
          profile.emailVerified ? 1 : 0,
          profile.name || profile.email?.split("@")[0] || "User",
          profile.avatarUrl || null,
          now,
          now,
        )

      const accountStmt = d1
        .prepare(`
          INSERT INTO ${accountTbl} (id, user_id, provider_id, account_id, access_token, refresh_token, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .bind(
          accountId,
          userId,
          provider,
          profile.providerAccountId,
          encryptedAccessToken,
          encryptedRefreshToken,
          now,
          now,
        )

      await d1.batch([userStmt, accountStmt])

      dbUser = {
        id: userId,
        email: profile.email || `${provider}_${profile.providerAccountId}@flare.local`,
        email_verified: profile.emailVerified ? 1 : 0,
        name: profile.name || profile.email?.split("@")[0] || "User",
        image: profile.avatarUrl,
        role: "user",
      }
    }
  }

  const defaultUsername = (profile.email || "user")
    .split("@")[0]
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")

  const finalUser: NuxtFlareUser = dbUser
    ? {
        ...dbUser,
        id: dbUser.id,
        email: dbUser.email,
        name: dbUser.name,
        avatarUrl: dbUser.image || dbUser.avatar_url || dbUser.avatar,
        avatar: dbUser.image || dbUser.avatar_url || dbUser.avatar,
        username: dbUser.username || defaultUsername,
        emailVerified: Boolean(dbUser.email_verified),
        role: dbUser.role || "user",
      }
    : {
        id: profile.providerAccountId || crypto.randomUUID(),
        email: profile.email || `${provider}@flare.local`,
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        avatar: profile.avatarUrl,
        username: defaultUsername,
        emailVerified: profile.emailVerified,
        role: "user",
      }

  // Hook 1: flare:auth:oauth:success
  const nitroApp = (globalThis as any).useNitroApp?.()
  await nitroApp?.hooks?.callHook("flare:auth:oauth:success", {
    event,
    provider,
    user: Object.assign(finalUser, { isNew }),
    tokens,
  })

  // Hook 2: flare:auth:session:create
  const sessionData: NuxtFlareSession = {
    user: finalUser,
    provider,
    loggedInAt: now,
    tenantId: (event as any)?.context?.tenant?.id ?? undefined,
  }

  await nitroApp.hooks?.callHook("flare:auth:session:create", {
    event,
    user: finalUser,
    session: sessionData,
  })

  // Register device session in D1/KV (Phase 3 multi-device tracking)
  const sessionCfg = authConfig.session || {}

  try {
    const deviceSession = await createDeviceSession(event, finalUser, {
      provider,
      maxAge: sessionCfg.maxAge || 604800,
      maxSessionsPerUser: sessionCfg.maxSessionsPerUser ?? 5,
      backend: sessionCfg.backend || "cookie",
      sessionTable: tableOptions.sessionTable,
    })

    // Embed sessionId in the sealed cookie for revocation
    sessionData.sessionId = deviceSession.sessionId
  } catch (err) {
    console.warn("[flare:auth] Failed to register device session:", err)
    // Non-critical — session cookie is still valid without D1 registry
  }

  // Set sealed session cookie
  await setAuthSession(event, sessionData)

  return sessionData
}

export interface DeleteAccountOptions extends AuthTableOverrideOptions {
  confirm?: boolean
  phrase?: string
  turnstileToken?: string
  cascadeOrg?: boolean
}

/**
 * Permanently deletes a user account and purges all related sessions, OAuth accounts, 2FA
 * credentials, WebAuthn authenticators, API tokens, and notification records. Throws 400 if user is
 * sole owner of an organization and cascadeOrg is not specified.
 */
export async function deleteUserAccount(
  event: RequestEvent,
  userId: string,
  options: DeleteAccountOptions = {},
): Promise<{ success: boolean; userId: string }> {
  const bindingName = (globalThis as any).process?.env?.FLARE_DEFAULT_DB_BINDING || "DB"
  const d1 = getD1Binding(bindingName, event)

  // 1. Check organization ownership constraints using 'member' & 'organization' tables
  const memberTbl = await resolveAuthTableName(event, "member", options)
  const organizationTbl = await resolveAuthTableName(event, "organization", options)
  const notificationTbl = resolveTableName("notification", event)
  const pushSubscriptionTbl = resolveTableName("push_subscription", event)
  const userTbl = await resolveAuthTableName(event, "user", options)

  const memberships = await d1
    .prepare(
      `SELECT m.organization_id, m.role, o.name as org_name FROM ${memberTbl} m LEFT JOIN ${organizationTbl} o ON m.organization_id = o.id WHERE m.user_id = ? AND m.role = 'owner'`,
    )
    .bind(userId)
    .all()

  const ownedOrgs = memberships.results || []
  for (const org of ownedOrgs) {
    const otherOwners = await d1
      .prepare(
        `SELECT COUNT(*) as count FROM ${memberTbl} WHERE organization_id = ? AND role = 'owner' AND user_id != ?`,
      )
      .bind(org.organization_id, userId)
      .first()

    const otherOwnerCount = Number(otherOwners?.count || 0)
    if (otherOwnerCount === 0) {
      if (options.cascadeOrg) {
        // Cascade delete the organization
        await d1
          .prepare(`DELETE FROM ${organizationTbl} WHERE id = ?`)
          .bind(org.organization_id)
          .run()
      } else {
        throw new Error(
          `Cannot delete account: You are the sole owner of organization "${String(org.org_name || org.organization_id)}". Transfer ownership or delete the organization first, or pass cascadeOrg: true.`,
        )
      }
    }
  }

  // 2. Revoke and clean up all device sessions (D1 + KV)
  await revokeAllDeviceSessions(event, userId)

  // 3. Purge non-FK related tables (notifications & push subscriptions)
  for (const tbl of [notificationTbl, pushSubscriptionTbl]) {
    try {
      await d1.prepare(`DELETE FROM ${tbl} WHERE user_id = ?`).bind(userId).run()
    } catch (err: any) {
      const msg = String(err?.message || err).toLowerCase()
      if (!msg.includes("no such table")) {
        throw err
      }
    }
  }

  // 4. Delete user record from 'user' table
  // (ON DELETE CASCADE removes account, session, two_factor, passkey, member, api_token)
  await d1.prepare(`DELETE FROM ${userTbl} WHERE id = ?`).bind(userId).run()

  // 4. Emit Nitro hook
  try {
    const nitroApp = (globalThis as any).useNitroApp?.()
    await (nitroApp?.hooks as any)?.callHook("flare:auth:account:delete", {
      event,
      userId,
    })
  } catch {}

  return { success: true, userId }
}

/**
 * Evaluates whether Multi-Factor Authentication is required for a user based on user 2FA enrollment
 * and global/organization MFA policies.
 */
export async function resolveMfaStatus(
  d1: any,
  user: { id: string; role?: string },
  authConfig: any = {},
  event?: RequestEvent,
): Promise<{ mfaRequired: boolean; mfaVerified: boolean }> {
  let userHas2FA = false
  if (d1 && user?.id) {
    try {
      const twoFactorTbl = resolveTableName("two_factor", event)
      const twoFa = await d1
        .prepare(`SELECT 1 FROM ${twoFactorTbl} WHERE user_id = ? LIMIT 1`)
        .bind(user.id)
        .first()
      userHas2FA = Boolean(twoFa)
    } catch {}
  }

  const mfaCfg = typeof authConfig.mfa === "object" ? authConfig.mfa : {}
  const roleEnforced =
    mfaCfg.enforce === "role" &&
    Array.isArray(mfaCfg.roles) &&
    mfaCfg.roles.includes(user.role || "user")
  const globalEnforced = mfaCfg.enforce === true
  const required = userHas2FA || globalEnforced || roleEnforced

  return {
    mfaRequired: required,
    mfaVerified: !required,
  }
}

/**
 * Role tiers recognized by NuxtFlare role resolution:
 *
 * - 'super': Full system & tenant control, owner of the instance
 * - 'admin': Administrative operations (content, users, settings)
 * - 'moderator': Moderation capabilities (comments, reviews, submissions)
 * - 'developer': Technical observer (analytics, logs, error monitoring, read-only diagnostic)
 * - 'user': Standard user / member
 */
// NuxtFlareRole and getRoleFromEnv are defined in role-env.ts and re-exported above.

export interface ResolveUserRoleResult {
  /** Whether the user already exists in the database */
  exists: boolean
  /** The suggested role derived from FLARE_*_EMAILS env vars (defaults to 'user') */
  suggestedRole: NuxtFlareRole
  /** The user's current role in the database, if they exist */
  currentRole?: string | null
  /** The user record from the database, if found */
  user?: any | null
}

/**
 * Preflight utility to inspect user registration status and suggested role before creating an
 * account.
 *
 * Informs developers whether the email already exists in D1 and what role it maps to according to
 * environment configuration (FLARE_*_EMAILS).
 *
 * Developers retain full programmatic control over role assignment and user creation. Supports both
 * `(event, email)` (standard Nuxt/Nitro convention) and `(email, event?)`.
 *
 * @example
 *   ;```ts
 *   const { exists, suggestedRole } = await resolveUserRole(event, email)
 *   if (!exists) {
 *     await createUser({ email, role: suggestedRole })
 *   }
 *   ```
 */
export async function resolveUserRole(
  event: RequestEvent,
  email: string,
  options?: AuthTableOverrideOptions,
): Promise<ResolveUserRoleResult>
export async function resolveUserRole(
  email: string,
  event?: RequestEvent,
  options?: AuthTableOverrideOptions,
): Promise<ResolveUserRoleResult>
export async function resolveUserRole(
  arg1: any,
  arg2?: any,
  options?: AuthTableOverrideOptions,
): Promise<ResolveUserRoleResult> {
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
  const suggestedRole = getRoleFromEnv(normalizedEmail, event)

  if (!normalizedEmail) {
    return {
      exists: false,
      suggestedRole: "user",
      currentRole: null,
      user: null,
    }
  }

  let exists = false
  let currentRole: string | null = null
  let user: any = null

  const userTableName = await resolveAuthTableName(event, "user", options)

  try {
    const bindingName =
      (globalThis as any).process?.env?.FLARE_DEFAULT_DB_BINDING ||
      ((event?.context as any)?.cloudflare?.env as any)?.FLARE_DEFAULT_DB_BINDING ||
      "DB"
    const d1 = getD1Binding(bindingName, event)
    if (d1) {
      const existingUser = await d1
        .prepare(`SELECT * FROM ${userTableName} WHERE LOWER(email) = LOWER(?) LIMIT 1`)
        .bind(normalizedEmail)
        .first()

      if (existingUser) {
        exists = true
        currentRole = (existingUser as any).role ? String((existingUser as any).role) : "user"
        user = existingUser
      }
    }
  } catch {
    // If D1 is unavailable or table does not exist, return exists: false gracefully
  }

  return {
    exists,
    suggestedRole,
    currentRole,
    user,
  }
}
