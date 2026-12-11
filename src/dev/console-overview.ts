import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { FEATURE_DEPS } from "../utils/features"
import { isPackageInstalled } from "../utils/pkg"
import { buildDevWranglerConfig, resolveProjectName } from "./wrangler"

export interface ConsoleCheckItem {
  id: string
  category: "binding" | "dependency" | "secret" | "config"
  label: string
  status: "ok" | "warn" | "error"
  detail: string
  fix?: string
}

export interface ConsoleOverviewReport {
  projectName: string
  mode: "local" | "remote"
  generatedAt: string
  summary: { ok: number; warn: number; error: number }
  enabledFeatures: Array<{ key: string; label: string; enabled: boolean }>
  checks: ConsoleCheckItem[]
  wranglerConfig: Record<string, unknown>
}

export async function buildConsoleOverview(
  nuxt: Nuxt,
  options: FlareOptions,
): Promise<ConsoleOverviewReport> {
  const rootDir = nuxt.options.rootDir
  const projectName = resolveProjectName(nuxt as any, options as any)
  const isRemote = Boolean(options.remote || process.env.FLARE_CF_REMOTE)
  const cfToken = process.env.CLOUDFLARE_API_TOKEN || ""
  const cfAccountId = process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CF_ACCOUNT_ID || ""
  const hasRealToken = Boolean(cfToken && !cfToken.startsWith("dummy-dev-"))
  const hasRealAccount = Boolean(cfAccountId && !cfAccountId.startsWith("dummy-dev-"))

  const wranglerConfig = await buildDevWranglerConfig(nuxt as any, options as any)
  const checks: ConsoleCheckItem[] = []

  // 1. Enabled Features List
  const featureEntries: Array<{ key: string; label: string; enabled: boolean }> = [
    { key: "db", label: "D1 Database", enabled: Boolean(options.db || options.d1) },
    { key: "kv", label: "KV Storage", enabled: Boolean(options.kv) },
    { key: "blob", label: "R2 Blob", enabled: Boolean(options.blob || options.r2) },
    { key: "cache", label: "Edge Cache", enabled: Boolean(options.cache) },
    { key: "ai", label: "Workers AI", enabled: Boolean(options.ai) },
    { key: "vectorize", label: "Vectorize", enabled: Boolean(options.vectorize) },
    { key: "queue", label: "Queues", enabled: Boolean(options.queue) },
    { key: "do", label: "Durable Objects", enabled: Boolean(options.do) },
    { key: "workflows", label: "Workflows", enabled: Boolean(options.workflows) },
    { key: "images", label: "Images", enabled: Boolean(options.images) },
    { key: "browser", label: "Browser", enabled: Boolean(options.browser) },
    { key: "hyperdrive", label: "Hyperdrive", enabled: Boolean(options.hyperdrive) },
    { key: "analytics", label: "Analytics Engine", enabled: Boolean(options.analytics) },
    { key: "ratelimit", label: "Rate Limiting", enabled: Boolean(options.ratelimit) },
    {
      key: "versionMetadata",
      label: "Version Metadata",
      enabled: Boolean(options.versionMetadata),
    },
    { key: "secretsStore", label: "Secrets Store", enabled: Boolean(options.secretsStore) },
    { key: "email", label: "Email", enabled: Boolean(options.email || options.mail) },
    { key: "auth", label: "Auth", enabled: Boolean(options.auth) },
    { key: "realtime", label: "Realtime", enabled: Boolean(options.realtime) },
    { key: "agents", label: "Agents", enabled: Boolean(options.agents) },
    { key: "multitenant", label: "Multitenant", enabled: Boolean(options.multitenant) },
    { key: "studio", label: "Studio", enabled: Boolean(options.studio) },
    { key: "console", label: "Console", enabled: Boolean(options.console) },
  ]

  // 2. Wrangler Binding Checks
  const bindingChecks: Array<{ enabled: boolean; ok: boolean; label: string; key: string }> = [
    {
      enabled: Boolean(options.db || options.d1),
      ok: Array.isArray(wranglerConfig.d1_databases) && wranglerConfig.d1_databases.length > 0,
      label: "D1 Database binding",
      key: "d1_databases",
    },
    {
      enabled: Boolean(options.kv),
      ok: Array.isArray(wranglerConfig.kv_namespaces) && wranglerConfig.kv_namespaces.length > 0,
      label: "KV Namespace binding",
      key: "kv_namespaces",
    },
    {
      enabled: Boolean(options.blob || options.r2),
      ok: Array.isArray(wranglerConfig.r2_buckets) && wranglerConfig.r2_buckets.length > 0,
      label: "R2 Bucket binding",
      key: "r2_buckets",
    },
    {
      enabled: Boolean(options.queue),
      ok: Boolean(
        wranglerConfig.queues &&
        typeof wranglerConfig.queues === "object" &&
        ((Array.isArray((wranglerConfig.queues as Record<string, unknown>).producers) &&
          ((wranglerConfig.queues as Record<string, unknown>).producers as unknown[]).length > 0) ||
          (Array.isArray((wranglerConfig.queues as Record<string, unknown>).consumers) &&
            ((wranglerConfig.queues as Record<string, unknown>).consumers as unknown[]).length >
              0)),
      ),
      label: "Queue binding",
      key: "queues",
    },
    {
      enabled: Boolean(options.hyperdrive),
      ok: Array.isArray(wranglerConfig.hyperdrive) && wranglerConfig.hyperdrive.length > 0,
      label: "Hyperdrive binding",
      key: "hyperdrive",
    },
    {
      enabled: Boolean(options.versionMetadata),
      ok: Boolean(wranglerConfig.version_metadata),
      label: "Version Metadata binding",
      key: "version_metadata",
    },
    {
      enabled: Boolean(options.ratelimit),
      ok: Array.isArray(wranglerConfig.ratelimits) && wranglerConfig.ratelimits.length > 0,
      label: "Rate Limiting binding",
      key: "ratelimits",
    },
    {
      enabled: Boolean(options.analytics),
      ok:
        Array.isArray(wranglerConfig.analytics_engine_datasets) &&
        wranglerConfig.analytics_engine_datasets.length > 0,
      label: "Analytics Engine binding",
      key: "analytics_engine_datasets",
    },
  ]

  for (const check of bindingChecks) {
    if (!check.enabled) continue
    checks.push({
      id: `binding-${check.key}`,
      category: "binding",
      label: check.label,
      status: check.ok ? "ok" : "warn",
      detail: check.ok
        ? `Configured in resolved wrangler.json (${check.key}).`
        : `Feature enabled, but no "${check.key}" entry found in resolved wrangler.json.`,
    })
  }

  // Remote-only bindings in local dev (ai, images)
  if (options.ai) {
    const hasAi = Boolean(wranglerConfig.ai)
    checks.push({
      id: "binding-ai",
      category: "binding",
      label: "Workers AI binding",
      status: hasAi ? "ok" : "warn",
      detail: hasAi
        ? "Workers AI binding active."
        : "Stripped in local dev without CLOUDFLARE_API_TOKEN (runs with remote: true or token).",
    })
  }
  if (options.images) {
    const hasImages = Boolean(wranglerConfig.images)
    checks.push({
      id: "binding-images",
      category: "binding",
      label: "Cloudflare Images binding",
      status: hasImages ? "ok" : "warn",
      detail: hasImages
        ? "Cloudflare Images binding active."
        : "Stripped in local dev without CLOUDFLARE_API_TOKEN; raw R2 fallback active.",
    })
  }
  if (options.browser) {
    const hasBrowser = Boolean(wranglerConfig.browser)
    checks.push({
      id: "binding-browser",
      category: "binding",
      label: "Browser Rendering binding",
      status: hasBrowser ? "ok" : "warn",
      detail: hasBrowser
        ? "Browser Rendering binding active."
        : "Stripped in local dev without CLOUDFLARE_API_TOKEN (runs with remote: true or token).",
    })
  }
  if (options.vectorize) {
    const hasVectorize =
      Array.isArray(wranglerConfig.vectorize) && wranglerConfig.vectorize.length > 0
    checks.push({
      id: "binding-vectorize",
      category: "binding",
      label: "Vectorize binding",
      status: hasVectorize ? "ok" : "warn",
      detail: hasVectorize
        ? "Vectorize binding active."
        : "Local mock active (Wrangler Vectorize requires remote: true or CLOUDFLARE_API_TOKEN).",
    })
  }
  if (options.do || options.realtime || options.agents) {
    const hasDo = Boolean(
      wranglerConfig.durable_objects &&
      typeof wranglerConfig.durable_objects === "object" &&
      Array.isArray((wranglerConfig.durable_objects as Record<string, unknown>).bindings) &&
      ((wranglerConfig.durable_objects as Record<string, unknown>).bindings as unknown[]).length >
        0,
    )
    checks.push({
      id: "binding-durable-objects",
      category: "binding",
      label: "Durable Objects binding",
      status: hasDo ? "ok" : "warn",
      detail: hasDo
        ? "Durable Objects bindings active."
        : "Local in-memory fallback active (getPlatformProxy stub omits Nitro worker DO exports).",
    })
  }

  // 3. Optional Dependency Checks
  const depChecks: Array<{ enabled: boolean; feature: keyof typeof FEATURE_DEPS; label: string }> =
    [
      { enabled: Boolean(options.db || options.d1), feature: "drizzle", label: "Drizzle ORM" },
      { enabled: Boolean(options.browser), feature: "browser", label: "Browser Puppeteer" },
      { enabled: Boolean(options.hyperdrive), feature: "postgres", label: "PostgreSQL driver" },
      { enabled: Boolean(options.fate), feature: "fate", label: "Fate client" },
      {
        enabled: Boolean(
          typeof options.auth === "object" &&
          options.auth &&
          (options.auth.webauthn || options.auth.webAuthn),
        ),
        feature: "webauthn",
        label: "WebAuthn server",
      },
    ]

  for (const dep of depChecks) {
    if (!dep.enabled) continue
    const pkgs = Object.keys(FEATURE_DEPS[dep.feature].dependencies)
    const missing = pkgs.filter((p) => !isPackageInstalled(p, rootDir, { localOnly: true }))
    checks.push({
      id: `dep-${dep.feature}`,
      category: "dependency",
      label: `${dep.label} (${pkgs.join(", ")})`,
      status: missing.length === 0 ? "ok" : "error",
      detail:
        missing.length === 0
          ? "Installed in workspace."
          : `Missing package(s): ${missing.join(", ")}.`,
      ...(missing.length > 0 ? { fix: `nf add ${dep.feature}` } : {}),
    })
  }

  // 4. Secrets & Remote Credentials Check (masked)
  const appSecret = process.env.NUXT_APP_SECRET || process.env.NUXT_SESSION_PASSWORD || ""
  const hasRealSecret = Boolean(
    appSecret && !appSecret.startsWith("dummy-dev-") && appSecret.length >= 16,
  )
  checks.push({
    id: "secret-app",
    category: "secret",
    label: "App / Session Secret",
    status: hasRealSecret ? "ok" : "warn",
    detail: hasRealSecret
      ? "NUXT_APP_SECRET / NUXT_SESSION_PASSWORD is configured."
      : "Using dev/ephemeral secret. Set a 32+ char NUXT_APP_SECRET before deploying.",
    ...(hasRealSecret ? {} : { fix: "nf secret push" }),
  })

  if (isRemote) {
    checks.push({
      id: "secret-cf-remote",
      category: "secret",
      label: "Remote Cloudflare Credentials",
      status: hasRealAccount && hasRealToken ? "ok" : "error",
      detail:
        hasRealAccount && hasRealToken
          ? "CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are set."
          : "remote: true requires real CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.",
    })
  } else {
    checks.push({
      id: "config-mode",
      category: "config",
      label: "Local Miniflare Emulation",
      status: "ok",
      detail: "Running in local dev mode (no remote Cloudflare credentials required).",
    })
  }

  // 5. Auth + Cloudflare Access Check
  if (typeof options.auth === "object" && options.auth?.cloudflareAccess) {
    const ca = options.auth.cloudflareAccess
    const hasTeam = Boolean(ca.teamDomain || process.env.CF_ACCESS_TEAM_DOMAIN)
    const hasAud = Boolean(ca.aud || process.env.CF_ACCESS_AUD)
    checks.push({
      id: "config-cf-access",
      category: "config",
      label: "Cloudflare Access (Zero Trust)",
      status: hasTeam && hasAud ? "ok" : "warn",
      detail:
        hasTeam && hasAud
          ? "teamDomain and aud are configured."
          : "Missing teamDomain or aud (set in auth.cloudflareAccess or CF_ACCESS_* env).",
    })
  }

  const summary = {
    ok: checks.filter((c) => c.status === "ok").length,
    warn: checks.filter((c) => c.status === "warn").length,
    error: checks.filter((c) => c.status === "error").length,
  }

  return {
    projectName,
    mode: isRemote ? "remote" : "local",
    generatedAt: new Date().toISOString(),
    summary,
    enabledFeatures: featureEntries,
    checks,
    wranglerConfig,
  }
}
