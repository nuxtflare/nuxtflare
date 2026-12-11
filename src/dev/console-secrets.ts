import { existsSync, readFileSync, writeFileSync } from "node:fs"

import type { Nuxt } from "@nuxt/schema"
import { join } from "pathe"

import type { FlareOptions } from "../types"
import { getConsoleDevEnv } from "./console-proxy"
import { buildDevWranglerConfig } from "./wrangler"

export interface EnvEntry {
  key: string
  value: string
  source: ".env" | ".dev.vars"
  isSecret: boolean
}

export interface BindingSummary {
  type: string
  binding: string
  detail: string
  active: boolean
}

export interface SecretsStoreEntry {
  binding: string
  storeId: string
  secretName: string
  active: boolean
}

function isSecretKey(key: string): boolean {
  const upper = key.toUpperCase()
  if (
    upper.startsWith("FLARE_") &&
    (upper.endsWith("_ID") ||
      upper.endsWith("_BINDING") ||
      upper.endsWith("_BUCKET") ||
      upper.endsWith("_NAME"))
  ) {
    return false
  }
  if (upper === "CLOUDFLARE_ACCOUNT_ID" || upper === "CF_ACCOUNT_ID") return false
  if (upper === "NODE_ENV" || upper === "PORT" || upper === "HOST") return false

  return (
    upper.includes("SECRET") ||
    upper.includes("PASSWORD") ||
    upper.includes("TOKEN") ||
    upper.includes("KEY") ||
    upper.includes("AUTH") ||
    upper.includes("PRIVATE") ||
    upper.includes("SIGNING") ||
    upper.includes("CREDENTIAL")
  )
}

function parseEnvFile(filePath: string, source: ".env" | ".dev.vars"): EnvEntry[] {
  if (!existsSync(filePath)) return []
  const entries: EnvEntry[] = []
  try {
    const raw = readFileSync(filePath, "utf8")
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith("#")) continue
      const eqIdx = trimmed.indexOf("=")
      if (eqIdx === -1) continue
      const key = trimmed.slice(0, eqIdx).trim()
      if (!key) continue
      let value = trimmed.slice(eqIdx + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      entries.push({
        key,
        value,
        source,
        isSecret: isSecretKey(key),
      })
    }
  } catch {
    // Ignore unreadable env files
  }
  return entries
}

function formatEnvValue(val: string): string {
  if (val === "" || /[\s#"'\\]/.test(val)) {
    return JSON.stringify(val)
  }
  return val
}

function upsertEnvFile(filePath: string, key: string, value: string): void {
  const existingLines = existsSync(filePath) ? readFileSync(filePath, "utf8").split(/\r?\n/) : []
  let replaced = false
  const nextLines = existingLines.map((line) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) return line
    const eqIdx = trimmed.indexOf("=")
    if (eqIdx === -1) return line
    const lineKey = trimmed.slice(0, eqIdx).trim()
    if (lineKey === key) {
      replaced = true
      return `${key}=${formatEnvValue(value)}`
    }
    return line
  })

  if (!replaced) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1] === "") {
      nextLines[nextLines.length - 1] = `${key}=${formatEnvValue(value)}`
    } else {
      nextLines.push(`${key}=${formatEnvValue(value)}`)
    }
  }

  const content = `${nextLines.filter((_, idx) => idx < nextLines.length - 1 || nextLines[idx] !== "").join("\n")}\n`
  writeFileSync(filePath, content, "utf8")
}

function removeFromEnvFile(filePath: string, key: string): boolean {
  if (!existsSync(filePath)) return false
  const existingLines = readFileSync(filePath, "utf8").split(/\r?\n/)
  let removed = false
  const nextLines = existingLines.filter((line) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) return true
    const eqIdx = trimmed.indexOf("=")
    if (eqIdx === -1) return true
    const lineKey = trimmed.slice(0, eqIdx).trim()
    if (lineKey === key) {
      removed = true
      return false
    }
    return true
  })

  if (removed) {
    const body = nextLines.join("\n").replace(/\n+$/, "")
    writeFileSync(filePath, body ? `${body}\n` : "", "utf8")
  }
  return removed
}

async function readRequestJson(event: any): Promise<Record<string, unknown>> {
  if (event?.req && typeof event.req.json === "function") {
    return (await event.req.json()) as Record<string, unknown>
  }
  if (event?.request && typeof event.request.json === "function") {
    return (await event.request.json()) as Record<string, unknown>
  }
  return {}
}

function collectBindings(
  wranglerConfig: Record<string, unknown>,
  env: Record<string, unknown>,
): {
  bindings: BindingSummary[]
  secretsStore: SecretsStoreEntry[]
  wranglerVars: Array<{ key: string; value: string }>
} {
  const bindings: BindingSummary[] = []
  const secretsStore: SecretsStoreEntry[] = []

  const addList = (
    items: unknown,
    type: string,
    getBinding: (item: Record<string, unknown>) => string,
    getDetail: (item: Record<string, unknown>) => string,
  ) => {
    if (!Array.isArray(items)) return
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue
      const item = raw as Record<string, unknown>
      const binding = getBinding(item)
      if (!binding) continue
      bindings.push({
        type,
        binding,
        detail: getDetail(item),
        active: Boolean(env[binding]),
      })
    }
  }

  addList(
    wranglerConfig.d1_databases,
    "D1 Database",
    (i) => String(i.binding || ""),
    (i) => String(i.database_name || i.database_id || "local"),
  )
  addList(
    wranglerConfig.kv_namespaces,
    "KV Namespace",
    (i) => String(i.binding || ""),
    (i) => String(i.id || "local"),
  )
  addList(
    wranglerConfig.r2_buckets,
    "R2 Bucket",
    (i) => String(i.binding || ""),
    (i) => String(i.bucket_name || "local"),
  )
  addList(
    (wranglerConfig.queues as Record<string, unknown> | undefined)?.producers,
    "Queue Producer",
    (i) => String(i.binding || ""),
    (i) => String(i.queue || ""),
  )
  addList(
    wranglerConfig.durable_objects &&
      (wranglerConfig.durable_objects as Record<string, unknown>).bindings,
    "Durable Object",
    (i) => String(i.name || ""),
    (i) => String(i.class_name || ""),
  )
  addList(
    wranglerConfig.vectorize,
    "Vectorize",
    (i) => String(i.binding || ""),
    (i) => String(i.index_name || ""),
  )
  addList(
    wranglerConfig.hyperdrive,
    "Hyperdrive",
    (i) => String(i.binding || ""),
    (i) => String(i.id || ""),
  )
  addList(
    wranglerConfig.services,
    "Service Binding",
    (i) => String(i.binding || ""),
    (i) => String(i.service || ""),
  )
  addList(
    wranglerConfig.analytics_engine_datasets,
    "Analytics Engine",
    (i) => String(i.binding || ""),
    (i) => String(i.dataset || ""),
  )
  addList(
    wranglerConfig.ratelimits,
    "Rate Limit",
    (i) => String(i.name || ""),
    (i) => String(i.namespace_id || ""),
  )
  addList(
    wranglerConfig.workflows,
    "Workflow",
    (i) => String(i.binding || ""),
    (i) => String(i.class_name || i.name || ""),
  )

  for (const singleKey of ["ai", "browser", "images", "version_metadata"] as const) {
    const entry = wranglerConfig[singleKey] as Record<string, unknown> | undefined
    if (entry && entry.binding) {
      const binding = String(entry.binding)
      bindings.push({
        type: singleKey,
        binding,
        detail: "Singleton binding",
        active: Boolean(env[binding]),
      })
    }
  }

  if (Array.isArray(wranglerConfig.secrets_store_secrets)) {
    for (const raw of wranglerConfig.secrets_store_secrets) {
      if (!raw || typeof raw !== "object") continue
      const item = raw as Record<string, unknown>
      const binding = String(item.binding || "")
      if (!binding) continue
      secretsStore.push({
        binding,
        storeId: String(item.store_id || ""),
        secretName: String(item.secret_name || ""),
        active: Boolean(env[binding]),
      })
    }
  }

  const varsObj = (wranglerConfig.vars || {}) as Record<string, unknown>
  const wranglerVars = Object.entries(varsObj).map(([key, value]) => ({
    key,
    value: typeof value === "string" ? value : JSON.stringify(value),
  }))

  return { bindings, secretsStore, wranglerVars }
}

export async function handleConsoleSecretsRequest(
  event: any,
  nuxt: Nuxt,
  options: FlareOptions,
): Promise<Record<string, unknown>> {
  const method = String(
    event?.req?.method || event?.request?.method || event?.method || "GET",
  ).toUpperCase()
  const rootDir = nuxt.options.rootDir
  const envPath = join(rootDir, ".env")
  const devVarsPath = join(rootDir, ".dev.vars")

  if (method === "POST") {
    const body = await readRequestJson(event)
    const action = String(body.action || "set")
    const targetFile = body.file === ".dev.vars" ? ".dev.vars" : ".env"
    const filePath = targetFile === ".dev.vars" ? devVarsPath : envPath
    const key = String(body.key || "").trim()

    if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      return {
        ok: false,
        error:
          "Invalid key name. Use letters, numbers, and underscores (starting with a letter or _).",
      }
    }

    if (action === "delete") {
      const removed = removeFromEnvFile(filePath, key)
      return {
        ok: removed,
        error: removed ? undefined : `Key "${key}" not found in ${targetFile}.`,
      }
    }

    if (action === "set") {
      const value = String(body.value ?? "")
      upsertEnvFile(filePath, key, value)
      return { ok: true, file: targetFile, key }
    }

    return { ok: false, error: `Unknown action: ${action}` }
  }

  const [{ env, error: envError }, wranglerConfig] = await Promise.all([
    getConsoleDevEnv(nuxt, options),
    buildDevWranglerConfig(nuxt as any, options as any),
  ])

  const envEntries = [...parseEnvFile(envPath, ".env"), ...parseEnvFile(devVarsPath, ".dev.vars")]

  const { bindings, secretsStore, wranglerVars } = collectBindings(
    wranglerConfig as Record<string, unknown>,
    env,
  )

  return {
    envEntries,
    hasDotEnv: existsSync(envPath),
    hasDevVars: existsSync(devVarsPath),
    wranglerVars,
    secretsStore,
    bindings,
    proxyError: envError || null,
  }
}
