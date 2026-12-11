import type { Table } from "drizzle-orm"
import { createError, type RequestEvent } from "nuxt/server"

import { getTableOverrides, resolveTableName } from "./table-names"

export type AuthTableKey =
  | "user"
  | "session"
  | "account"
  | "verification"
  | "two_factor"
  | "passkey"
  | "organization"
  | "member"
  | "invitation"
  | "audit_log"

export type FeatureTableKey =
  | AuthTableKey
  | "comment"
  | "comment_report"
  | "comment_reaction"
  | "notification"
  | "push_subscription"
  | "tenant"
  | "domain"

export interface AuthTableOverrideOptions {
  userTable?: Table | string
  sessionTable?: Table | string
  accountTable?: Table | string
  verificationTable?: Table | string
  twoFactorTable?: Table | string
  passkeyTable?: Table | string
  organizationTable?: Table | string
  memberTable?: Table | string
  invitationTable?: Table | string
  auditLogTable?: Table | string
}

export interface SchemaTableOverrideOptions extends AuthTableOverrideOptions {
  commentTable?: Table | string
  commentReportTable?: Table | string
  commentReactionTable?: Table | string
  notificationTable?: Table | string
  pushSubscriptionTable?: Table | string
  tenantTable?: Table | string
  domainTable?: Table | string
}

interface TableMeta {
  aliases: string[]
  optionKey: keyof SchemaTableOverrideOptions
  fieldHelper: string
  moduleLabel: string
  exportName: string
}

const TABLE_META: Record<FeatureTableKey, TableMeta> = {
  // Auth
  user: {
    aliases: ["user", "users"],
    optionKey: "userTable",
    fieldHelper: "authUserFields",
    moduleLabel: "auth",
    exportName: "user",
  },
  session: {
    aliases: ["session", "sessions"],
    optionKey: "sessionTable",
    fieldHelper: "authSessionFields",
    moduleLabel: "auth",
    exportName: "session",
  },
  account: {
    aliases: ["account", "accounts", "provider", "providers"],
    optionKey: "accountTable",
    fieldHelper: "authProviderFields",
    moduleLabel: "auth",
    exportName: "account",
  },
  verification: {
    aliases: ["verification", "verifications"],
    optionKey: "verificationTable",
    fieldHelper: "authVerificationFields",
    moduleLabel: "auth",
    exportName: "verification",
  },
  two_factor: {
    aliases: ["twoFactor", "two_factor"],
    optionKey: "twoFactorTable",
    fieldHelper: "authTwoFactorFields",
    moduleLabel: "auth",
    exportName: "twoFactor",
  },
  passkey: {
    aliases: ["passkey", "passkeys"],
    optionKey: "passkeyTable",
    fieldHelper: "authPasskeyFields",
    moduleLabel: "auth",
    exportName: "passkey",
  },
  organization: {
    aliases: ["organization", "organizations", "org", "orgs"],
    optionKey: "organizationTable",
    fieldHelper: "authOrgFields",
    moduleLabel: "auth",
    exportName: "organization",
  },
  member: {
    aliases: ["member", "members"],
    optionKey: "memberTable",
    fieldHelper: "authMemberFields",
    moduleLabel: "auth",
    exportName: "member",
  },
  invitation: {
    aliases: ["invitation", "invitations"],
    optionKey: "invitationTable",
    fieldHelper: "authInvitationFields",
    moduleLabel: "auth",
    exportName: "invitation",
  },
  audit_log: {
    aliases: ["auditLogs", "auditLog", "audit_log"],
    optionKey: "auditLogTable",
    fieldHelper: "authAuditLogFields",
    moduleLabel: "auth",
    exportName: "auditLogs",
  },

  // Comments
  comment: {
    aliases: ["comment", "comments", "flareComments"],
    optionKey: "commentTable",
    fieldHelper: "commentFields",
    moduleLabel: "comments",
    exportName: "comment",
  },
  comment_report: {
    aliases: ["commentReport", "commentReports", "flareCommentReports"],
    optionKey: "commentReportTable",
    fieldHelper: "commentReportFields",
    moduleLabel: "comments",
    exportName: "commentReport",
  },
  comment_reaction: {
    aliases: ["commentReaction", "commentReactions", "flareCommentReactions"],
    optionKey: "commentReactionTable",
    fieldHelper: "commentReactionFields",
    moduleLabel: "comments",
    exportName: "commentReaction",
  },

  // Notifications
  notification: {
    aliases: ["notification", "notifications"],
    optionKey: "notificationTable",
    fieldHelper: "notificationFields",
    moduleLabel: "notifications",
    exportName: "notification",
  },
  push_subscription: {
    aliases: ["pushSubscription", "pushSubscriptions"],
    optionKey: "pushSubscriptionTable",
    fieldHelper: "pushSubscriptionFields",
    moduleLabel: "notifications",
    exportName: "pushSubscription",
  },

  // Tenants
  tenant: {
    aliases: ["tenant", "tenants"],
    optionKey: "tenantTable",
    fieldHelper: "tenantFields",
    moduleLabel: "tenants",
    exportName: "tenant",
  },
  domain: {
    aliases: ["domain", "domains"],
    optionKey: "domainTable",
    fieldHelper: "tenantDomainFields",
    moduleLabel: "tenants",
    exportName: "domain",
  },
}

let cachedRuntimeSchema: Record<string, unknown> | null | undefined

async function loadRuntimeSchema(): Promise<Record<string, unknown> | null> {
  if (cachedRuntimeSchema !== undefined) return cachedRuntimeSchema
  try {
    const mod = (await import("#flare/schema")) as Record<string, unknown>
    cachedRuntimeSchema = (mod?.schema as Record<string, unknown>) || mod || null
  } catch {
    cachedRuntimeSchema = null
  }
  return cachedRuntimeSchema
}

const DRIZZLE_NAME_SYMBOL = Symbol.for("drizzle:Name")

/** Extracts the SQL table name from a Drizzle table object or string. */
export function extractDrizzleTableName(table: unknown): string | null {
  if (!table) return null
  if (typeof table === "string") return table.trim() || null
  if (typeof table === "object") {
    const record = table as Record<symbol | string, unknown>
    const symName = record[DRIZZLE_NAME_SYMBOL]
    if (typeof symName === "string" && symName.length > 0) return symName
    const metaName =
      record._ && typeof record._ === "object"
        ? (record._ as Record<string, unknown>).name
        : undefined
    if (typeof metaName === "string" && metaName.length > 0) return metaName
  }
  return null
}

/**
 * Resolves the SQL table name for any NuxtFlare feature table (`user`, `session`, `comment`,
 * `store_product`, `store_order`, `tenant`, `customer`, `notification`, etc.) using:
 *
 * 1. Explicit table override passed in `options` (e.g. `{ productTable: schema.myProducts }`).
 * 2. Convention-over-configuration lookup on `#flare/schema` (e.g. `schema.product` /
 *    `schema.storeProduct`).
 * 3. `resolveTableName(key, event)` fallback when running outside Nuxt's `#flare/schema` context or
 *    when a `tables` override is configured.
 *
 * Throws a clear 500 error if an explicit table option is `undefined` or if `#flare/schema` is
 * active without the required table.
 */
export async function resolveSchemaTableName(
  event: RequestEvent | undefined,
  key: FeatureTableKey,
  options?: SchemaTableOverrideOptions,
): Promise<string> {
  const meta = TABLE_META[key]

  if (options && meta.optionKey in options) {
    const explicit = options[meta.optionKey]
    const resolved = extractDrizzleTableName(explicit)
    if (!resolved) {
      throw createError({
        statusCode: 500,
        statusMessage: "Missing Schema Table",
        message: `[flare:${meta.moduleLabel}] \`${meta.optionKey}\` was passed as ${String(explicit)}. Define \`${meta.exportName}\` in flare/db/schema.ts or pass a valid Drizzle table.`,
      })
    }
    return resolved
  }

  const runtimeSchema = await loadRuntimeSchema()
  if (runtimeSchema) {
    for (const alias of meta.aliases) {
      const candidate = runtimeSchema[alias]
      const resolved = extractDrizzleTableName(candidate)
      if (resolved) return resolved
    }

    const overrides = getTableOverrides(event)
    if (overrides[key] || overrides[meta.aliases[0]!]) {
      return resolveTableName(key, event)
    }

    throw createError({
      statusCode: 500,
      statusMessage: "Missing Schema Table",
      message: `[flare:${meta.moduleLabel}] Missing "${key}" table in your Drizzle schema. Define \`export const ${meta.exportName} = sqliteTable("${key}", { ... })\` in flare/db/schema.ts or pass \`{ ${meta.optionKey}: schema.yourTable }\`.`,
    })
  }

  return resolveTableName(key, event)
}

export const resolveAuthTableName = resolveSchemaTableName as (
  event: RequestEvent | undefined,
  key: AuthTableKey,
  options?: AuthTableOverrideOptions,
) => Promise<string>
