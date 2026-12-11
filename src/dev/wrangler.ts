import { existsSync, readFileSync } from "node:fs"
import { readFile, writeFile, mkdir } from "node:fs/promises"

import { defu } from "defu"
import { join, relative, resolve } from "pathe"

import type { ModuleOptions, NuxtInstance } from "../types.js"
import { resolveBindingName } from "../utils/bindings.js"
import { discoverDatabases } from "../utils/drizzle.js"
import { findDurableObjectFiles } from "../utils/durable-objects.js"
import { findJobFiles } from "../utils/jobs.js"
import { parseJsonc } from "../utils/jsonc.js"
import { discoverBlobs, discoverKVs } from "../utils/kv-blob.js"
import { discoverQueues, findQueueFiles } from "../utils/queue.js"
import { discoverRealtimeRooms } from "../utils/realtime.js"
import { findScheduledTasks } from "../utils/tasks.js"
import { discoverVectorize } from "../utils/vectorize.js"
import { findWorkflowFiles } from "../utils/workflows.js"

/**
 * Resolves the canonical project/worker name using a prioritized cascade:
 *
 * 1. `flare: { site: { name: '...' } }`
 * 2. `flare: { name: '...' }`
 * 3. Nuxt Site Config `site: { name: '...' }`
 * 4. `CLOUDFLARE_PROJECT_NAME` or `WRANGLER_NAME` environment variable
 * 5. `package.json` -> `name`
 * 6. Fallback: `"flare-app"`
 */
export function resolveProjectName(nuxt: NuxtInstance, options?: ModuleOptions): string {
  const merged = {
    ...(nuxt.options as any).flare,
    ...options,
  } as Record<string, any>

  const siteConfig = (nuxt.options as any).site || {}
  let rawName =
    merged.workerName ||
    merged.site?.name ||
    merged.name ||
    siteConfig.name ||
    process.env.CLOUDFLARE_PROJECT_NAME ||
    process.env.WRANGLER_NAME ||
    process.env.FLARE_WORKER_NAME ||
    process.env.WORKER_NAME ||
    process.env.CF_WORKER_NAME ||
    ""

  if (!rawName) {
    try {
      const pkgPath = resolve(nuxt.options.rootDir, "package.json")
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"))
        if (pkg.name) rawName = pkg.name
      }
    } catch {}
  }

  // Cloudflare Workers name requirement: alphanumeric and lowercase with dashes only (^[a-z0-9-]+$)
  const sanitized = (rawName || "")
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")

  return sanitized || "flare-app"
}

/**
 * Automatically generates a temporary `.nuxt/wrangler.json` for Cloudflare dev emulation, so
 * developers never need to manually create or maintain a `wrangler.json` file.
 */
export async function createWranglerConfig(
  nuxt: NuxtInstance,
  options: ModuleOptions,
): Promise<Record<string, any>> {
  // Check if user has an optional root wrangler file for custom overrides
  let rootConfig: Record<string, any> = {}
  for (const file of ["wrangler.jsonc", "wrangler.json"]) {
    const rootPath = join(nuxt.options.rootDir, file)
    if (existsSync(rootPath)) {
      try {
        const content = await readFile(rootPath, "utf8")
        rootConfig = parseJsonc<Record<string, any>>(content)
        break
      } catch {}
    }
  }

  const compatDate =
    typeof nuxt.options.compatibilityDate === "string"
      ? nuxt.options.compatibilityDate
      : nuxt.options.compatibilityDate?.default || "2025-02-01"

  const projectName = resolveProjectName(nuxt, options)

  const baseConfig: Record<string, any> = {
    $schema: "node_modules/wrangler/config-schema.json",
    name: projectName,
    compatibility_date: compatDate,
    compatibility_flags: ["nodejs_compat"],
    observability: { enabled: true },
  }

  const isRemote = Boolean(options.remote || process.env.FLARE_CF_REMOTE)

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CF_ACCOUNT_ID
  if (accountId) {
    baseConfig.account_id = accountId
  }

  const layers = (nuxt.options as any)._layers || [
    {
      cwd: nuxt.options.rootDir,
      config: nuxt.options,
    },
  ]

  // 1. Cloudflare KV auto-binding (folder, .env, options.kv, or built-ins)
  const allKVs = discoverKVs(layers, options)
  if (allKVs.length > 0) {
    baseConfig.kv_namespaces = allKVs.map((k) => ({
      binding: k.binding,
      id: k.id,
      ...(isRemote ? { remote: true } : {}),
    }))
  }

  // 2. Cloudflare R2 Blob auto-binding (folder, .env, options.blob/r2)
  const allBlobs = discoverBlobs(layers, options)
  if (allBlobs.length > 0) {
    baseConfig.r2_buckets = allBlobs.map((b) => ({
      binding: b.binding,
      bucket_name: b.bucketName,
      ...(isRemote ? { remote: true } : {}),
    }))
  }

  // 3. Cloudflare D1 Database & Hyperdrive auto-bindings
  const allDbs = discoverDatabases(layers, options)
  const isDbActive =
    options.db !== false &&
    Boolean(
      options.db ||
      options.d1 ||
      options.auth ||
      options.comments ||
      options.notifications ||
      allDbs.some((d) => d.schemaFiles.length > 0),
    )

  if (isDbActive) {
    const buildDir = (nuxt.options as any).buildDir || resolve(nuxt.options.rootDir, ".nuxt")
    const d1Databases: any[] = []

    for (const db of allDbs) {
      if (db.dialect === "sqlite") {
        const relMigrationsDir = relative(buildDir, db.migrationsDir).replace(/\\/g, "/")
        d1Databases.push({
          binding: db.binding,
          database_name: db.databaseName || db.binding,
          database_id: db.databaseId,
          migrations_dir: relMigrationsDir,
          migrations_pattern: `${relMigrationsDir}/*/migration.sql`,
          ...(isRemote ? { remote: true } : {}),
        })
      } else if (db.dialect === "postgres" || db.dialect === "mysql") {
        baseConfig.hyperdrive = baseConfig.hyperdrive || []
        if (!baseConfig.hyperdrive.some((h: any) => h.binding === db.binding)) {
          baseConfig.hyperdrive.push({
            binding: db.binding,
            id: db.databaseId,
          })
        }
      }
    }

    if (d1Databases.length > 0) {
      baseConfig.d1_databases = d1Databases
    }
  }

  // 4. Cloudflare Edge Cache KV auto-binding
  if (options.cache) {
    const cacheConfig = typeof options.cache === "object" ? options.cache : {}
    const cacheBinding = cacheConfig.binding || resolveBindingName("cache")
    const cacheId =
      (cacheConfig as any).id ||
      process.env.FLARE_CACHE_ID ||
      process.env.CACHE_ID ||
      `${cacheBinding}_LOCAL_DEV`
    baseConfig.kv_namespaces = baseConfig.kv_namespaces || []
    baseConfig.kv_namespaces.push({
      binding: cacheBinding,
      id: cacheId,
      ...(isRemote ? { remote: true } : {}),
    })
  }

  // 5. Cloudflare Workers AI auto-binding
  // Workers AI requires remote proxy. In local dev, getPlatformProxy requires
  // CLOUDFLARE_API_TOKEN. If not present in local dev, omit from wrangler.json
  // so Miniflare doesn't fail to load KV, D1, and R2 bindings.
  if (options.ai || options.agents) {
    const hasToken = Boolean(
      process.env.CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_ACCOUNT_ID || isRemote,
    )
    if (hasToken || !nuxt.options.dev) {
      const aiBinding = resolveBindingName("ai")
      baseConfig.ai = {
        binding: aiBinding,
      }
    }
  }

  // 6. Cloudflare Vectorize auto-binding
  const layersForVectorize = nuxt.options._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  const discoveredVectorize = discoverVectorize(layersForVectorize, options)
  if (options.vectorize || options.agents || discoveredVectorize.length > 0) {
    const vectorizeBindings: any[] = []
    const primaryVec = discoveredVectorize.find((v) => v.isPrimary)

    for (const v of discoveredVectorize) {
      vectorizeBindings.push({
        binding: v.binding,
        index_name: v.indexName,
        ...(isRemote ? { remote: true } : {}),
      })
    }

    if ((options.vectorize || options.agents) && !primaryVec) {
      const vectorizeBinding = resolveBindingName("vectorize")
      const indexName = `${vectorizeBinding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
      vectorizeBindings.unshift({
        binding: vectorizeBinding,
        index_name: indexName,
        ...(isRemote ? { remote: true } : {}),
      })
    }

    baseConfig.vectorize = vectorizeBindings
  }

  // 7. Cloudflare Queues & Background Jobs auto-binding
  const layersForQueues = nuxt.options._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  const discoveredQueues = discoverQueues(layersForQueues, options)
  if (options.queue || options.jobs || discoveredQueues.length > 0) {
    baseConfig.queues = baseConfig.queues || {}
    const producers: any[] = []
    const consumers: any[] = []

    const primaryDiscovered = discoveredQueues.find((q) => q.isPrimary)
    const needsDefaultQueue = (options.queue || options.jobs) && !primaryDiscovered

    for (const dq of discoveredQueues) {
      producers.push({
        binding: dq.binding,
        queue: dq.queueName,
        ...(dq.deliveryDelay !== undefined ? { delivery_delay: dq.deliveryDelay } : {}),
        ...(isRemote ? { remote: true } : {}),
      })
    }

    if (needsDefaultQueue) {
      const queueBinding = resolveBindingName("queue")
      const queueName =
        process.env.FLARE_QUEUE_NAME ||
        `${queueBinding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
      producers.unshift({
        binding: queueBinding,
        queue: queueName,
        ...(isRemote ? { remote: true } : {}),
      })
    }

    baseConfig.queues.producers = producers

    const queueFiles = findQueueFiles(layersForQueues)
    const jobFiles = options.jobs
      ? findJobFiles(
          layersForQueues,
          typeof options.jobs === "object" && options.jobs.dir ? options.jobs.dir : "server/jobs",
        )
      : []

    for (const dq of discoveredQueues) {
      const hasConsumerSettings =
        queueFiles.length > 0 ||
        (dq.isPrimary && jobFiles.length > 0) ||
        dq.maxBatchSize !== undefined ||
        dq.maxBatchTimeout !== undefined ||
        dq.maxRetries !== undefined ||
        dq.deadLetterQueue !== undefined ||
        dq.maxConcurrency !== undefined ||
        dq.retryDelay !== undefined

      if (hasConsumerSettings) {
        consumers.push({
          queue: dq.queueName,
          max_batch_size: dq.maxBatchSize ?? 10,
          max_batch_timeout: dq.maxBatchTimeout ?? 5,
          ...(dq.maxRetries !== undefined ? { max_retries: dq.maxRetries } : {}),
          ...(dq.deadLetterQueue ? { dead_letter_queue: dq.deadLetterQueue } : {}),
          ...(dq.maxConcurrency !== undefined ? { max_concurrency: dq.maxConcurrency } : {}),
          ...(dq.retryDelay !== undefined ? { retry_delay: dq.retryDelay } : {}),
        })
      }
    }

    if (needsDefaultQueue && (queueFiles.length > 0 || jobFiles.length > 0)) {
      const jobsConfig = typeof options.jobs === "object" ? options.jobs : {}
      const queueBinding = resolveBindingName("queue")
      const queueName =
        process.env.FLARE_QUEUE_NAME ||
        `${queueBinding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
      consumers.unshift({
        queue: queueName,
        max_batch_size: jobsConfig.maxBatchSize ?? 10,
        max_batch_timeout: jobsConfig.maxBatchTimeout ?? 5,
      })
    }

    if (consumers.length > 0) {
      baseConfig.queues.consumers = consumers
    }
  }

  // Cloudflare Workflows auto-binding
  if (options.workflows) {
    const workflowsConfig = typeof options.workflows === "object" ? options.workflows : {}
    const wfFiles = findWorkflowFiles(
      nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }],
      workflowsConfig.dir || "server/workflows",
    )

    if (wfFiles.length > 0) {
      baseConfig.workflows = wfFiles.map((wf) => {
        const bindingName = `WORKFLOW_${wf.name.toUpperCase()}`
        const className = `${wf.name.charAt(0).toUpperCase()}${wf.name.slice(1)}Workflow`
        return {
          name: wf.name,
          binding: bindingName,
          class_name: className,
        }
      })
    }
  }

  // 8. Cloudflare Analytics Engine auto-binding
  if (options.analytics) {
    const analyticsOpts = typeof options.analytics === "object" ? options.analytics : undefined
    const analyticsBinding = resolveBindingName("analytics", analyticsOpts?.binding)
    const datasetName =
      analyticsOpts?.dataset ||
      process.env.FLARE_ANALYTICS_DATASET ||
      `${analyticsBinding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`

    baseConfig.analytics_engine_datasets = [
      {
        binding: analyticsBinding,
        dataset: datasetName,
      },
    ]
  }

  // 9. Cloudflare Rate Limiting auto-binding
  if (options.ratelimit) {
    const rateLimitBinding = resolveBindingName("ratelimit", undefined, "RATE_LIMITER")
    const limit = typeof options.ratelimit === "object" ? (options.ratelimit.limit ?? 100) : 100
    const period = typeof options.ratelimit === "object" ? (options.ratelimit.period ?? 60) : 60
    const namespaceId =
      typeof options.ratelimit === "object" ? (options.ratelimit.namespaceId ?? 1001) : 1001

    baseConfig.ratelimits = [
      {
        name: rateLimitBinding,
        namespace_id: String(namespaceId),
        simple: {
          limit,
          period,
        },
      },
    ]
  }

  // 10. Cloudflare Hyperdrive auto-binding
  if (options.hyperdrive) {
    const hyperdriveBinding = resolveBindingName("hyperdrive")
    const id = process.env.FLARE_HYPERDRIVE_ID || `${hyperdriveBinding}_LOCAL_DEV`
    const localConnectionString =
      (typeof options.hyperdrive === "object"
        ? (options.hyperdrive as any).localConnectionString
        : undefined) ||
      process.env.LOCAL_CONNECTION_STRING ||
      process.env.FLARE_HYPERDRIVE_LOCAL_URL

    baseConfig.hyperdrive = [
      {
        binding: hyperdriveBinding,
        id,
        ...(localConnectionString
          ? { localConnectionString }
          : nuxt.options.dev && !isRemote
            ? { localConnectionString: "postgresql://postgres:postgres@localhost:5432/postgres" }
            : {}),
        ...(isRemote ? { remote: true } : {}),
      },
    ]
  }

  // 11. Cloudflare Browser Rendering auto-binding
  if (options.browser) {
    const browserBinding = resolveBindingName("browser")

    baseConfig.browser = {
      binding: browserBinding,
    }
  }

  // 11b. Cloudflare Images auto-binding
  if (options.images) {
    const imagesBinding = resolveBindingName(
      "images",
      typeof options.images === "object" ? options.images.binding : undefined,
      "IMAGES",
    )

    baseConfig.images = {
      binding: imagesBinding,
    }
  }

  // 11c. Cloudflare Version Metadata auto-binding
  if (options.versionMetadata) {
    const versionMetaBinding = resolveBindingName(
      "versionMetadata",
      typeof options.versionMetadata === "object" ? options.versionMetadata.binding : undefined,
      "CF_VERSION_METADATA",
    )

    baseConfig.version_metadata = {
      binding: versionMetaBinding,
    }
  }

  // 11d. Cloudflare Secrets Store auto-binding
  if (options.secretsStore && typeof options.secretsStore === "object") {
    const entries = Array.isArray(options.secretsStore)
      ? options.secretsStore.map((item) => ({
          binding: item.binding,
          store_id: item.store_id || item.storeId || "",
          secret_name: item.secret_name || item.secretName || item.binding,
        }))
      : Object.entries(options.secretsStore).map(([binding, item]) => ({
          binding,
          store_id: item.store_id || item.storeId || "",
          secret_name: item.secret_name || item.secretName || binding,
        }))

    if (entries.length > 0) {
      baseConfig.secrets_store_secrets = entries
    }
  }

  // 12. Cloudflare Send Email auto-binding
  if (options.email || options.mail) {
    const emailBinding = resolveBindingName(
      "email",
      typeof options.email === "object" ? options.email.binding : undefined,
      "EMAIL",
    )

    baseConfig.send_email = [
      {
        name: emailBinding,
        ...(isRemote ? { remote: true } : {}),
      },
    ]
  }

  // 13. Cloudflare Cron Triggers auto-binding
  const isCronDisabled = options.cron === false
  if (!isCronDisabled) {
    let crons: string[] = []

    // Option A: cron is a map — extract schedule keys as cron triggers
    if (options.cron && typeof options.cron === "object") {
      crons = Object.keys(options.cron as Record<string, string[]>)
    }

    // Option B: cron: true — derive from nitro.scheduledTasks (or wrangler overrides)
    if (!crons.length) {
      const nitroScheduled = (nuxt.options as any).nitro?.scheduledTasks
      const nitroCrons = nitroScheduled ? Object.keys(nitroScheduled) : []
      crons = (nuxt.options as any).nitro?.cloudflare?.wrangler?.triggers?.crons || nitroCrons
    }

    // Option C: Auto-discover defineScheduledTask({ cron: "..." }) files across Nuxt layers
    const discoveredTasks = findScheduledTasks(
      nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }],
    )
    for (const task of discoveredTasks) {
      if (task.cron && !crons.includes(task.cron)) {
        crons.push(task.cron)
      }
    }

    if (crons.length > 0) {
      baseConfig.triggers = { crons }
    }
  }

  // 14. Cloudflare Durable Objects auto-binding (Realtime, Agents & Custom DOs)
  const discoveredDOs = findDurableObjectFiles(nuxt.options?._layers || [])
  const discoveredRealtimeRooms = discoverRealtimeRooms(nuxt.options?._layers || [])
  if (
    options.do ||
    options.realtime ||
    options.agents ||
    discoveredDOs.length > 0 ||
    discoveredRealtimeRooms.length > 0
  ) {
    baseConfig.durable_objects = baseConfig.durable_objects || { bindings: [] }
    baseConfig.durable_objects.bindings = baseConfig.durable_objects.bindings || []
    baseConfig.migrations = baseConfig.migrations || []

    if (options.realtime || discoveredRealtimeRooms.length > 0 || (!options.agents && options.do)) {
      const doBinding = resolveBindingName(
        "do",
        typeof options.realtime === "object" ? options.realtime.binding : undefined,
        "FLARE_ROOM_DO",
      )
      baseConfig.durable_objects.bindings.push({
        name: doBinding,
        class_name: "NuxtFlareRoomDO",
      })
      baseConfig.migrations.push({
        tag: "v1-realtime-room",
        new_classes: ["NuxtFlareRoomDO"],
      })

      // Realtime Durable Object runtime configuration vars
      if (typeof options.realtime === "object") {
        if (options.realtime.historyLimit) {
          baseConfig.vars = baseConfig.vars || {}
          baseConfig.vars.REALTIME_HISTORY_LIMIT = String(options.realtime.historyLimit)
        }
        if (options.realtime.maxConnectionsPerRoom) {
          baseConfig.vars = baseConfig.vars || {}
          baseConfig.vars.MAX_CONNECTIONS_PER_ROOM = String(options.realtime.maxConnectionsPerRoom)
        }
      }
      if (process.env.REALTIME_HISTORY_LIMIT && !baseConfig.vars?.REALTIME_HISTORY_LIMIT) {
        baseConfig.vars = baseConfig.vars || {}
        baseConfig.vars.REALTIME_HISTORY_LIMIT = String(process.env.REALTIME_HISTORY_LIMIT)
      }
      if (process.env.MAX_CONNECTIONS_PER_ROOM && !baseConfig.vars?.MAX_CONNECTIONS_PER_ROOM) {
        baseConfig.vars = baseConfig.vars || {}
        baseConfig.vars.MAX_CONNECTIONS_PER_ROOM = String(process.env.MAX_CONNECTIONS_PER_ROOM)
      }
    }

    if (options.agents) {
      const agentsConfig = (typeof options.agents === "object" ? options.agents : {}) as any
      const agentBinding = agentsConfig.binding || "FLARE_AGENT_DO"
      baseConfig.durable_objects.bindings.push({
        name: agentBinding,
        class_name: "NuxtFlareAgentDO",
      })
      baseConfig.migrations.push({
        tag: "v1-agent-do",
        new_sqlite_classes: ["NuxtFlareAgentDO"],
      })
    }

    // Discovered custom Durable Objects
    for (const doFile of discoveredDOs) {
      baseConfig.durable_objects.bindings.push({
        name: doFile.bindingName,
        class_name: doFile.className,
      })
      baseConfig.migrations.push({
        tag: `v1-${doFile.name.toLowerCase()}`,
        new_sqlite_classes: [doFile.className],
      })
    }
  }

  // Merge user root configuration over auto-generated bindings
  const merged = defu(rootConfig, baseConfig)

  // Deduplicate array bindings by binding name
  if (Array.isArray(merged.kv_namespaces)) {
    const seen = new Set<string>()
    merged.kv_namespaces = merged.kv_namespaces.filter((item: any) => {
      if (!item?.binding || seen.has(item.binding)) return false
      seen.add(item.binding)
      return true
    })
  }

  if (Array.isArray(merged.r2_buckets)) {
    const seen = new Set<string>()
    merged.r2_buckets = merged.r2_buckets.filter((item: any) => {
      if (!item?.binding || seen.has(item.binding)) return false
      seen.add(item.binding)
      return true
    })
  }

  if (Array.isArray(merged.d1_databases)) {
    const seen = new Set<string>()
    merged.d1_databases = merged.d1_databases.filter((item: any) => {
      if (!item?.binding || seen.has(item.binding)) return false
      seen.add(item.binding)
      return true
    })
  }

  if (Array.isArray(merged.vectorize)) {
    const seen = new Set<string>()
    merged.vectorize = merged.vectorize.filter((item: any) => {
      if (!item?.binding || seen.has(item.binding)) return false
      seen.add(item.binding)
      return true
    })
  }

  if (Array.isArray(merged.workflows)) {
    const seen = new Set<string>()
    merged.workflows = merged.workflows.filter((item: any) => {
      if (!item?.name || seen.has(item.name)) return false
      seen.add(item.name)
      return true
    })
  }

  if (Array.isArray(merged.analytics_engine_datasets)) {
    const seen = new Set<string>()
    merged.analytics_engine_datasets = merged.analytics_engine_datasets.filter((item: any) => {
      if (!item?.binding || seen.has(item.binding)) return false
      seen.add(item.binding)
      return true
    })
  }

  if (Array.isArray(merged.ratelimits)) {
    const seen = new Set<string>()
    merged.ratelimits = merged.ratelimits.filter((item: any) => {
      if (!item?.name || seen.has(item.name)) return false
      seen.add(item.name)
      return true
    })
  }

  if (Array.isArray(merged.hyperdrive)) {
    const seen = new Set<string>()
    merged.hyperdrive = merged.hyperdrive.filter((item: any) => {
      if (!item?.binding || seen.has(item.binding)) return false
      seen.add(item.binding)
      return true
    })
  }

  if (Array.isArray(merged.send_email)) {
    const seen = new Set<string>()
    merged.send_email = merged.send_email.filter((item: any) => {
      if (!item?.name || seen.has(item.name)) return false
      seen.add(item.name)
      return true
    })
  }

  if (merged.durable_objects && Array.isArray(merged.durable_objects.bindings)) {
    const seen = new Set<string>()
    merged.durable_objects.bindings = merged.durable_objects.bindings.filter((item: any) => {
      if (!item?.name || seen.has(item.name)) return false
      seen.add(item.name)
      return true
    })
  }

  return merged
}

export async function buildDevWranglerConfig(
  nuxt: NuxtInstance,
  options: ModuleOptions,
): Promise<Record<string, any>> {
  const merged = await createWranglerConfig(nuxt, options)

  const isRemote = Boolean(options.remote || (process.env as any).FLARE_CF_REMOTE)
  const cfToken = process.env.CLOUDFLARE_API_TOKEN || ""
  const hasToken = Boolean(cfToken && !cfToken.startsWith("dummy-dev-"))

  // In local dev without remote credentials, remove remote-only or unexported-stub bindings
  // (ai, images, browser, vectorize, durable_objects) so getPlatformProxy boots cleanly without
  // noisy terminal warnings/errors. Console UI surfaces these statuses instead.
  if ((nuxt.options.dev || (nuxt.options as any)._prepare) && !isRemote && !hasToken) {
    if ((merged as any).ai) delete (merged as any).ai
    if ((merged as any).images) delete (merged as any).images
    if ((merged as any).browser) delete (merged as any).browser
    if ((merged as any).vectorize) delete (merged as any).vectorize
    if ((merged as any).durable_objects) {
      delete (merged as any).durable_objects
      if ((merged as any).migrations) delete (merged as any).migrations
    }
  }

  return merged
}

export async function generateDevWranglerConfig(
  nuxt: NuxtInstance,
  options: ModuleOptions,
): Promise<string> {
  const buildDir = nuxt.options.buildDir
  const configPath = join(buildDir, "wrangler.json")
  const merged = await buildDevWranglerConfig(nuxt, options)

  await mkdir(buildDir, { recursive: true })
  await writeFile(configPath, JSON.stringify(merged, null, 2), "utf8")

  return configPath
}
