import type { FlareOptions } from "../types"

export interface ManifestBindingSpec {
  type:
    | "d1"
    | "kv_namespace"
    | "r2_bucket"
    | "ai"
    | "vectorize"
    | "queue"
    | "hyperdrive"
    | "durable_object_namespace"
    | "browser"
    | "analytics_engine"
  name: string
  feature: string
  required: boolean
}

export interface ManifestSecretSpec {
  key: string
  feature: string
  required: boolean
  description: string
  generatable?: "secret" | "vapid"
}

export interface NuxtFlareCloudManifest {
  flareVersion: string
  workerName: string | null
  features: Record<string, boolean>
  expectedBindings: ManifestBindingSpec[]
  expectedSecrets: ManifestSecretSpec[]
  endpoints: {
    robots?: string
    sitemap?: string
    manifest?: string
    sw?: string
    og?: string
  }
  liveEnvPresence?: {
    bindings: Record<string, boolean>
    secrets: Record<string, boolean>
  }
}

/**
 * Builds a safe, secret-free structural manifest of NuxtFlare features, expected Cloudflare
 * bindings, expected secret keys, and well-known endpoints for NuxtFlare Cloud inspection.
 */
export function buildNuxtFlareManifest(
  options: FlareOptions,
  flareVersion = "0.0.0",
): NuxtFlareCloudManifest {
  const opts = options as Record<string, any>
  const hasDb = Boolean(opts.db || opts.d1)
  const hasKv = Boolean(opts.kv)
  const hasBlob = Boolean(opts.blob || opts.r2)
  const hasAi = Boolean(opts.ai)
  const hasVectorize = Boolean(opts.vectorize)
  const hasQueue = Boolean(opts.queue)
  const hasHyperdrive = Boolean(opts.hyperdrive)
  const hasBrowser = Boolean(opts.browser)
  const hasAnalytics = Boolean(opts.analytics)
  const hasDo = Boolean(opts.do || opts.agents)
  const hasAuth = Boolean(opts.auth)
  const hasEmail = Boolean(opts.email || opts.mail)
  const hasNotifications = Boolean(opts.notifications || opts.notify)
  const hasComments = Boolean(opts.comments)
  const hasAgents = Boolean(opts.agents)
  const hasMultitenant = Boolean(opts.multitenant)
  const hasSite = Boolean(opts.site || opts.seo)
  const hasPwa = Boolean(opts.pwa || (typeof opts.site === "object" && opts.site?.pwa))

  const features: Record<string, boolean> = {
    db: hasDb,
    kv: hasKv,
    blob: hasBlob,
    ai: hasAi,
    vectorize: hasVectorize,
    queue: hasQueue,
    workflows: Boolean(opts.workflows),
    hyperdrive: hasHyperdrive,
    browser: hasBrowser,
    analytics: hasAnalytics,
    ratelimit: Boolean(opts.ratelimit),
    do: hasDo,
    auth: hasAuth,
    email: hasEmail,
    notifications: hasNotifications,
    comments: hasComments,
    agents: hasAgents,
    multitenant: hasMultitenant,
    site: hasSite,
    pwa: hasPwa,
  }

  const expectedBindings: ManifestBindingSpec[] = []
  if (hasDb) {
    expectedBindings.push({
      type: "d1",
      name: typeof opts.db === "object" && opts.db.binding ? opts.db.binding : "DB",
      feature: "db",
      required: true,
    })
  }
  if (hasKv) {
    expectedBindings.push({
      type: "kv_namespace",
      name: typeof opts.kv === "object" && opts.kv.binding ? opts.kv.binding : "KV",
      feature: "kv",
      required: true,
    })
  }
  if (hasBlob) {
    expectedBindings.push({
      type: "r2_bucket",
      name: typeof opts.blob === "object" && opts.blob.binding ? opts.blob.binding : "BLOB",
      feature: "blob",
      required: true,
    })
  }
  if (hasAi) {
    expectedBindings.push({ type: "ai", name: "AI", feature: "ai", required: true })
  }
  if (hasVectorize) {
    expectedBindings.push({
      type: "vectorize",
      name:
        typeof opts.vectorize === "object" && opts.vectorize.binding
          ? opts.vectorize.binding
          : "VECTORIZE",
      feature: "vectorize",
      required: true,
    })
  }
  if (hasQueue) {
    expectedBindings.push({
      type: "queue",
      name: typeof opts.queue === "object" && opts.queue.binding ? opts.queue.binding : "QUEUE",
      feature: "queue",
      required: true,
    })
  }
  if (hasHyperdrive) {
    expectedBindings.push({
      type: "hyperdrive",
      name:
        typeof opts.hyperdrive === "object" && opts.hyperdrive.binding
          ? opts.hyperdrive.binding
          : "HYPERDRIVE",
      feature: "hyperdrive",
      required: true,
    })
  }
  if (hasBrowser) {
    expectedBindings.push({
      type: "browser",
      name: "BROWSER",
      feature: "browser",
      required: false,
    })
  }
  if (hasAnalytics) {
    expectedBindings.push({
      type: "analytics_engine",
      name: "ANALYTICS",
      feature: "analytics",
      required: false,
    })
  }

  const expectedSecrets: ManifestSecretSpec[] = []
  if (hasAuth || hasBlob) {
    expectedSecrets.push({
      key: "NUXT_APP_SECRET",
      feature: hasAuth ? "auth" : "blob",
      required: true,
      description: "Signing secret for auth sessions, preview tokens, and signed R2 URLs.",
      generatable: "secret",
    })
  }
  if (hasNotifications) {
    expectedSecrets.push(
      {
        key: "VAPID_PUBLIC_KEY",
        feature: "notifications",
        required: false,
        description: "Web Push VAPID public key.",
        generatable: "vapid",
      },
      {
        key: "VAPID_PRIVATE_KEY",
        feature: "notifications",
        required: false,
        description: "Web Push VAPID private key.",
        generatable: "vapid",
      },
    )
  }
  if (hasEmail) {
    expectedSecrets.push({
      key: "RESEND_API_KEY",
      feature: "email",
      required: false,
      description: "Transactional email provider API key (when not using CF Email Routing).",
    })
  }

  const endpoints: NuxtFlareCloudManifest["endpoints"] = {}
  if (hasSite) {
    endpoints.robots = "/robots.txt"
    endpoints.sitemap = "/sitemap.xml"
    endpoints.og = "/__flare/og"
  }
  if (hasPwa) {
    endpoints.manifest = "/manifest.webmanifest"
    endpoints.sw = "/sw.js"
  }

  return {
    flareVersion,
    workerName: typeof opts.workerName === "string" ? opts.workerName : null,
    features,
    expectedBindings,
    expectedSecrets,
    endpoints,
  }
}
