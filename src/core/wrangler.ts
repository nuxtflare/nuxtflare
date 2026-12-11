import { createRequire } from "node:module"

import { addNitroPlugin, addTemplate, hasNuxtModule } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"
import { resolve } from "pathe"

import { ensureDevEnv } from "../dev/env"
import { buildDevWranglerConfig } from "../dev/wrangler"
import type { FlareOptions } from "../types"

function validateWranglerBindings(
  config: Record<string, unknown>,
  options: FlareOptions,
  logger: ReturnType<typeof useLogger>,
  isLocalDevWithoutRemote: boolean,
): void {
  const checks: Array<{ enabled: unknown; present: boolean; label: string; key: string }> = [
    {
      enabled: options.d1 ?? options.db,
      present: Array.isArray(config.d1_databases) && config.d1_databases.length > 0,
      label: "D1 database",
      key: "d1_databases",
    },
    {
      enabled: options.kv,
      present: Array.isArray(config.kv_namespaces) && config.kv_namespaces.length > 0,
      label: "KV namespace",
      key: "kv_namespaces",
    },
    {
      enabled: options.blob,
      present: Array.isArray(config.r2_buckets) && config.r2_buckets.length > 0,
      label: "R2 bucket",
      key: "r2_buckets",
    },
    {
      enabled: options.queue,
      present: Boolean(
        config.queues &&
        typeof config.queues === "object" &&
        ((Array.isArray((config.queues as Record<string, unknown>).producers) &&
          ((config.queues as Record<string, unknown>).producers as unknown[]).length > 0) ||
          (Array.isArray((config.queues as Record<string, unknown>).consumers) &&
            ((config.queues as Record<string, unknown>).consumers as unknown[]).length > 0)),
      ),
      label: "Queue",
      key: "queues",
    },
    {
      enabled: options.hyperdrive,
      present: Array.isArray(config.hyperdrive) && config.hyperdrive.length > 0,
      label: "Hyperdrive",
      key: "hyperdrive",
    },
    {
      enabled: options.analytics,
      present:
        Array.isArray(config.analytics_engine_datasets) &&
        config.analytics_engine_datasets.length > 0,
      label: "Analytics Engine",
      key: "analytics_engine_datasets",
    },
    {
      enabled: options.versionMetadata,
      present: Boolean(config.version_metadata),
      label: "Version Metadata",
      key: "version_metadata",
    },
    {
      enabled: options.secretsStore,
      present:
        Array.isArray(config.secrets_store_secrets) && config.secrets_store_secrets.length > 0,
      label: "Secrets Store",
      key: "secrets_store_secrets",
    },
    {
      enabled: options.ratelimit,
      present: Array.isArray(config.ratelimits) && config.ratelimits.length > 0,
      label: "Rate Limiting",
      key: "ratelimits",
    },
  ]

  if (!isLocalDevWithoutRemote) {
    checks.push(
      {
        enabled: options.ai,
        present: Boolean(config.ai),
        label: "Workers AI",
        key: "ai",
      },
      {
        enabled: options.images,
        present: Boolean(config.images),
        label: "Cloudflare Images",
        key: "images",
      },
      {
        enabled: options.browser,
        present: Boolean(config.browser),
        label: "Browser Rendering",
        key: "browser",
      },
      {
        enabled: options.vectorize,
        present: Array.isArray(config.vectorize) && config.vectorize.length > 0,
        label: "Vectorize index",
        key: "vectorize",
      },
      {
        enabled: options.do,
        present: Boolean(
          config.durable_objects &&
          typeof config.durable_objects === "object" &&
          Array.isArray((config.durable_objects as Record<string, unknown>).bindings) &&
          ((config.durable_objects as Record<string, unknown>).bindings as unknown[]).length > 0,
        ),
        label: "Durable Objects",
        key: "durable_objects",
      },
    )
  }

  for (const check of checks) {
    if (check.enabled && !check.present) {
      logger.warn(
        `[flare] ${check.label} feature is enabled, but no \`${check.key}\` binding was found in the resolved Wrangler config.`,
      )
    }
  }
}

export async function setupWrangler(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  // 1. Dev Experience: Ensure dummy secrets in .env
  ensureDevEnv(nuxt.options.rootDir)

  // 2. Dev Runtime & Zero-Config Wrangler: Auto-generate .nuxt/wrangler.json
  addTemplate({
    filename: "wrangler.json",
    write: true,
    async getContents() {
      const config = await buildDevWranglerConfig(nuxt, options)
      const isRemote = Boolean(options.remote || process.env.FLARE_CF_REMOTE)
      const cfToken = process.env.CLOUDFLARE_API_TOKEN || ""
      const hasToken = Boolean(cfToken && !cfToken.startsWith("dummy-dev-"))
      const isLocalDevWithoutRemote = Boolean(
        (nuxt.options.dev || nuxt.options._prepare) && !isRemote && !hasToken,
      )
      validateWranglerBindings(config, options, logger, isLocalDevWithoutRemote)
      return JSON.stringify(config, null, 2)
    },
  })

  const configPath = resolve(nuxt.options.buildDir, "wrangler.json")
  process.env.FLARE_WRANGLER_CONFIG = configPath
  process.env.FLARE_PERSIST_PATH = resolve(nuxt.options.rootDir, ".wrangler/state/v3")

  // Remote dev mode: pass flag to dev-proxy so it uses remoteBindings: true
  if (options.remote) {
    process.env.FLARE_CF_REMOTE = "1"

    // Friendly DX: warn early if the account credential is missing
    const hasAccountId = process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CF_ACCOUNT_ID
    if (!hasAccountId) {
      logger.warn(
        "[flare] `remote: true` requires a Cloudflare account ID.\n" +
          "  Set CLOUDFLARE_ACCOUNT_ID in your .env file, or run `wrangler login` first.",
      )
    } else {
      logger.info(
        `[flare] Remote dev mode enabled — connecting to Cloudflare account ${hasAccountId.slice(0, 8)}…`,
      )
    }
  } else {
    delete process.env.FLARE_CF_REMOTE
  }
  try {
    const wranglerUrl = import.meta.resolve("wrangler")
    process.env.FLARE_WRANGLER_ENTRY = wranglerUrl
  } catch {
    try {
      const req = createRequire(import.meta.url)
      process.env.FLARE_WRANGLER_ENTRY = req.resolve("wrangler")
    } catch {}
  }

  if (nuxt.options.dev && !hasNuxtModule("@nuxthub/core") && !nuxt.options._prepare) {
    addNitroPlugin(resolver.resolve("./runtime/server/plugins/dev-proxy"))
  }
}
