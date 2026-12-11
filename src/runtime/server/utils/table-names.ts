import type { RequestEvent } from "nuxt/server"

import { getNuxtFlareConfig } from "./config"

export interface TableResolveOptions {
  prefix?: boolean | string
  tablePrefix?: boolean | string
  tables?: Record<string, string | undefined>
}

/**
 * Resolves the database table prefix. Priority:
 *
 * 1. Explicit `explicitPrefix` argument (if provided as boolean or string)
 * 2. `tablePrefix` or `prefix` from NuxtFlare runtimeConfig (via `event` or global)
 * 3. `process.env.FLARE_TABLE_PREFIX`
 *
 * Rules:
 *
 * - `false`, `""`, or `undefined` -> `""` (no prefix, clean singular table name)
 * - `true` -> `"flare_"`
 * - `"custom"` -> `"custom_"` (appends underscore if not present)
 * - `"custom_"` -> `"custom_"`
 */
export function getTablePrefix(event?: RequestEvent, explicitPrefix?: boolean | string): string {
  let prefix: boolean | string | undefined = explicitPrefix

  if (prefix === undefined) {
    try {
      const cfg = getNuxtFlareConfig(event) as any
      if (cfg) {
        prefix = cfg.tablePrefix ?? cfg.prefix
      }
    } catch {
      // In isolated environments without Nuxt runtime context, continue to env check
    }
  }

  if (prefix === undefined && typeof process !== "undefined" && process?.env) {
    const envVal = process.env.FLARE_TABLE_PREFIX
    if (envVal === "1" || envVal === "true") {
      prefix = true
    } else if (envVal && envVal !== "0" && envVal !== "false") {
      prefix = envVal
    }
  }

  if (!prefix || (prefix as any) === false) return ""
  if (prefix === true) return "flare_"
  return typeof prefix === "string" && prefix.endsWith("_") ? prefix : `${prefix}_`
}

/** Returns configured granular table name overrides from runtime config or options. */
export function getTableOverrides(event?: RequestEvent): Record<string, string> {
  try {
    const cfg = getNuxtFlareConfig(event) as any
    if (cfg?.tables && typeof cfg.tables === "object") {
      return cfg.tables
    }
  } catch {}

  if (typeof process !== "undefined" && process?.env?.FLARE_TABLES) {
    try {
      return JSON.parse(process.env.FLARE_TABLES)
    } catch {}
  }
  return {}
}

/**
 * Converts snake_case to camelCase for flexible lookup in `tables` option map (e.g. `audit_log` ->
 * `auditLog`, `comment_report` -> `commentReport`).
 */
function toCamelCase(str: string): string {
  return str.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase())
}

/**
 * Resolves a database table name given a base singular name and optional prefix/event/options.
 *
 * Resolution Order:
 *
 * 1. Granular table override (e.g. `tables.user` -> "profiles")
 * 2. Prefix + baseName (e.g. `tablePrefix: "q_"` + "session" -> "q_session")
 * 3. Clean singular baseName (default: "user", "comment", "customer")
 *
 * @example
 *   ;```ts
 *   resolveTableName("user") // "user"
 *   resolveTableName("user", "q_") // "q_user"
 *   resolveTableName("user", { tables: { user: "profiles" } }) // "profiles"
 *   resolveTableName("user", { tablePrefix: "q_", tables: { user: "profiles" } }) // "profiles"
 *   ```
 */
export function resolveTableName(
  baseName: string,
  prefixOrEventOrOptions?: boolean | string | RequestEvent | TableResolveOptions,
  event?: RequestEvent,
): string {
  let explicitPrefix: boolean | string | undefined
  let tablesMap: Record<string, string | undefined> | undefined
  let effectiveEvent: RequestEvent | undefined = event

  if (
    typeof prefixOrEventOrOptions === "object" &&
    prefixOrEventOrOptions !== null &&
    !("req" in prefixOrEventOrOptions && "res" in prefixOrEventOrOptions)
  ) {
    // TableResolveOptions
    const opts = prefixOrEventOrOptions as TableResolveOptions
    explicitPrefix = opts.tablePrefix ?? opts.prefix
    tablesMap = opts.tables
  } else if (
    typeof prefixOrEventOrOptions === "boolean" ||
    typeof prefixOrEventOrOptions === "string"
  ) {
    explicitPrefix = prefixOrEventOrOptions
  } else if (prefixOrEventOrOptions) {
    effectiveEvent = prefixOrEventOrOptions as RequestEvent
  }

  // 1. Check granular override from options or runtimeConfig
  const runtimeOverrides = getTableOverrides(effectiveEvent)
  const mergedTables = { ...runtimeOverrides, ...tablesMap }

  const camelKey = toCamelCase(baseName)
  const override = mergedTables[baseName] || mergedTables[camelKey]
  if (override) {
    return override
  }

  // 2. Otherwise apply table prefix
  const p = getTablePrefix(effectiveEvent, explicitPrefix)
  return `${p}${baseName}`
}

/**
 * Resolves an index name given the resolved table name and index suffix.
 *
 * @example
 *   ;```ts
 *   resolveIndexName("comment", "target") // "idx_comment_target"
 *   resolveIndexName("flare_comment", "target") // "idx_flare_comment_target"
 *   ```
 */
export function resolveIndexName(tableName: string, suffix: string): string {
  return `idx_${tableName}_${suffix}`
}
