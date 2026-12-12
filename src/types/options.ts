import type { Nuxt } from "@nuxt/schema"

import type { DurableObjectsOptions } from "../runtime/types/durable-object"
import type { ImagesOptions } from "../runtime/types/images"
import type { SecretsStoreOptions } from "../runtime/types/secrets-store"
import type { VersionMetadataOptions } from "../runtime/types/version-metadata"
import type { WorkflowsOptions } from "../runtime/types/workflows"
import type { AgentsOptions, BotsOptions, McpOptions } from "./ai"
import type { AnalyticsOptions } from "./analytics"
import type { AuthOptions, EmailOptions } from "./auth"
import type { CacheOptions } from "./cache"
import type { CommentsOptions } from "./comments"
import type { ConsoleOptions } from "./console"
import type { DbOptions } from "./db"
import type { MailOptions } from "./email"
import type { JobsOptions } from "./jobs"
import type { NotificationsOptions } from "./notifications"
import type { AppRateLimitOptions } from "./ratelimit"
import type { RealtimeOptions } from "./realtime"
import type { NuxtFlareSiteConfig } from "./site"
import type { BlobOptions } from "./storage"
import type { StudioOptions } from "./studio"
import type { MultitenantOptions } from "./tenant"

export interface NuxtFlareTablesConfig {
  [tableName: string]: string | undefined
}

/** Fate Relay-style data fetching options */
export interface FateOptions {
  /**
   * The route to mount the Fate batch handler on.
   *
   * @default "/fate"
   */
  endpoint?: string

  /**
   * Directory (relative to project root) where `views.ts` is located.
   *
   * @default "server/fate"
   */
  viewsDir?: string

  /**
   * Require an authenticated user session on the Fate endpoint. Set to `false` only if all mounted
   * Fate views are intentionally public.
   *
   * @default true
   */
  auth?: boolean
}

export interface FlareOptions {
  /**
   * Automatically install missing pinned feature dependencies in `nuxt dev`. Disabled by default;
   * set to `true` to opt in or install manually via `nf add <feature>`.
   *
   * @default false
   */
  autoInstall?: boolean

  /**
   * Database table prefix for NuxtFlare-managed tables (comments, notifications, multi-tenancy,
   * audit logs).
   *
   * - `false` or `""` (default): clean singular table names (`comment`, `audit_log`)
   * - `true`: standard `flare_` prefix (`flare_comment`, `flare_audit_log`)
   * - `string`: custom prefix e.g. `"q_"` (`q_comment`, `q_audit_log`)
   *
   * @default false
   */
  tablePrefix?: boolean | string

  /**
   * Shorthand alias for `tablePrefix`.
   *
   * @default false
   */
  prefix?: boolean | string

  /**
   * Granular table name overrides. Takes precedence over `tablePrefix`.
   *
   * @example
   *   ;```ts
   *   flare: {
   *   tablePrefix: "q_",
   *   tables: {
   *   user: "profiles", // overrides to "profiles" instead of "q_user"
   *   }
   *   }
   *   ```
   */
  tables?: NuxtFlareTablesConfig

  /** Project & site metadata (name, url, SEO, branding) */
  site?: NuxtFlareSiteConfig

  /** Native SEO engine configuration (alias for site config) */
  seo?: boolean | NuxtFlareSiteConfig

  /** Native Edge PWA configuration (manifest.webmanifest, /sw.js, and usePwa composable) */
  pwa?: boolean | import("./site").NuxtFlarePwaConfig

  /**
   * Cloudflare Worker service name override.
   *
   * By default, NuxtFlare infers the worker name from `package.json` -> `name` (sanitized for
   * Cloudflare).
   *
   * @example
   *   ;```ts
   *   flare: {
   *   workerName: "my-edge-app",
   *   }
   *   ```
   */
  workerName?: string

  /** Project / Cloudflare Worker name override (alias for workerName) */
  name?: string

  /**
   * Use live Cloudflare remote bindings during `nuxt dev` instead of local Miniflare emulation.
   *
   * @default false
   */
  remote?: boolean

  /**
   * Enable Cloudflare Workers AI integration for serverless LLMs, embeddings, and generative AI.
   *
   * @default false
   */
  ai?: boolean

  /**
   * Enable Cloudflare Vectorize integration for vector embeddings and semantic search.
   *
   * Supports `true`, an array of index names (e.g. `["products", "docs"]`), or a record of index
   * configs.
   *
   * @default false
   */
  vectorize?:
    | boolean
    | string[]
    | Record<
        string,
        | boolean
        | {
            binding?: string
            indexName?: string
            dimensions?: number
            metric?: "cosine" | "euclidean" | "dot-product"
            description?: string
          }
      >

  /**
   * Enable Cloudflare Queues integration for asynchronous message queues and background jobs.
   *
   * Supports `true`, an array of queue names (e.g. `["emails", "webhooks"]`), or a record of queue
   * configs.
   *
   * @default false
   */
  queue?:
    | boolean
    | string[]
    | Record<
        string,
        | boolean
        | {
            binding?: string
            queue?: string
            maxBatchSize?: number
            maxBatchTimeout?: number
            maxRetries?: number
            deadLetterQueue?: string
            maxConcurrency?: number
            retryDelay?: number
            deliveryDelay?: number
          }
      >

  /**
   * Enable Cloudflare Hyperdrive integration for pooled connections and query acceleration to
   * external PostgreSQL databases.
   *
   * @default false
   */
  hyperdrive?: boolean

  /**
   * Enable Cloudflare Browser Rendering integration for headless Chromium web scraping, PDF
   * generation, and automated screenshots.
   *
   * @default false
   */
  browser?: boolean

  /**
   * Enable Cloudflare Images binding (`env.IMAGES`) for native in-Worker image resizing, cropping,
   * format conversion (`webp`, `avif`, `jpeg`, `png`), and metadata inspection.
   *
   * @default false
   */
  images?: boolean | ImagesOptions

  /**
   * Enable Cloudflare Worker Version Metadata binding (`CF_VERSION_METADATA`) to expose `{ id, tag,
   * timestamp }` at runtime.
   *
   * @default false
   */
  versionMetadata?: boolean | VersionMetadataOptions

  /**
   * Enable Cloudflare Secrets Store bindings (`secrets_store_secrets`) for account-level shared
   * secrets across Workers.
   *
   * @default false
   */
  secretsStore?: boolean | SecretsStoreOptions

  /**
   * Enable Cloudflare Durable Objects binding for stateful, low-latency coordination, presence, and
   * modern RPC methods.
   *
   * @default false
   */
  do?: boolean | DurableObjectsOptions

  /**
   * Cloudflare Cron Triggers configuration.
   *
   * @default false
   */
  cron?: boolean | Record<string, string[]>

  /**
   * Enable Cloudflare Send Email integration for transactional emails.
   *
   * @default false
   */
  email?: boolean | EmailOptions

  /**
   * Direct Cloudflare D1 SQL database binding.
   *
   * @default false
   */
  d1?: boolean

  /**
   * Direct Cloudflare R2 Blob storage binding.
   *
   * @default false
   */
  r2?: boolean

  /**
   * Enable Edge Database powered by Drizzle ORM on Cloudflare D1 (Tier 2). Auto-imports `db`,
   * `useDrizzle()`, `schema`, and all Drizzle helpers.
   *
   * - `autoMigrate`: Automatically apply unapplied D1 migrations on `nuxt dev` startup (default:
   *   true). Production migrations run via `nf db migrate`.
   *
   * @default false
   */
  db?: boolean | DbOptions

  /**
   * Enable Cloudflare Key-Value (KV) storage. Auto-imports `kv` across server routes and handlers.
   *
   * Also supports `kv/` folder discovery (`kv/index.ts` for primary, `kv/<name>.ts` for secondary),
   * `.env` discovery (`KV_<NAME>_ID`), an array of secondary names, or a record of namespace
   * configs.
   *
   * @default false
   */
  kv?:
    | boolean
    | string[]
    | Record<string, boolean | { binding?: string; id?: string; ttl?: string | number }>

  /**
   * Enable Edge Cache Layer powered by Cloudflare KV (Tier 2). Mounts Nitro's `cache` storage
   * driver to Cloudflare KV in production. Enables SWR routeRules and `purgeCache()`.
   *
   * @default false
   */
  cache?: boolean | CacheOptions

  /**
   * Enable Cloudflare Edge Authentication powered by NuxtFlare Auth + D1 (Tier 2).
   *
   * @default false
   */
  auth?: boolean | AuthOptions

  /**
   * Enable Edge Blob / File System Layer powered by Cloudflare R2 (Tier 2).
   *
   * Also supports `blob/` folder discovery (`blob/index.ts` for primary, `blob/<name>.ts` for
   * secondary), `.env` discovery (`BLOB_<NAME>_BUCKET`), an array of bucket names, or a record.
   *
   * @default false
   */
  blob?:
    | boolean
    | BlobOptions
    | string[]
    | Record<string, boolean | BlobOptions | { binding?: string; bucket?: string }>

  /**
   * Enable NuxtFlare Media Studio tools (`<FlareDropZone>`, `<FlareImgCropper>`,
   * `<FlareImgStudio>`, `useStudioUpload()`). Zero-dependency, SSR-safe media upload, cropping, and
   * optimization components wired to NuxtFlare Blob.
   *
   * @default false
   */
  studio?: boolean | StudioOptions

  /**
   * Enable Realtime Layer powered by Cloudflare Durable Objects + KV (Tier 2).
   *
   * @default false
   */
  realtime?: boolean | RealtimeOptions

  /**
   * Enable Background Jobs Layer powered by Cloudflare Queues (Tier 2). Auto-scans `server/jobs/`
   * and exposes `defineJob()` and `dispatchJob()`.
   *
   * @default false
   */
  jobs?: boolean | JobsOptions

  /**
   * Enable Cloudflare Workflows durable execution engine (Tier 2). Auto-scans `server/workflows/`
   * and exposes `defineWorkflow()` and `useWorkflow()`.
   *
   * @default false
   */
  workflows?: boolean | WorkflowsOptions

  /**
   * Enable Edge Rate Limiting powered by Cloudflare RateLimiter / KV (Tier 2). Exposes
   * `assertRateLimit()`, `checkRateLimit()`, and per-route rate limiting.
   *
   * @default false
   */
  ratelimit?: boolean | AppRateLimitOptions

  /**
   * Enable Stateful Edge Agents & AI Streaming Layer (Tier 2). Backed by Cloudflare Durable Objects
   * (`NuxtFlareAgentDO`), Workers AI, and Vectorize. Exposes `defineAgent()`, `defineTool()`,
   * `useChat()`, `streamText()`, and `useAgent()`.
   *
   * @default false
   */
  agents?: boolean | AgentsOptions

  /**
   * Enable Edge Bots & Webhooks Suite. Auto-discovers bot webhook handlers in `server/bots/` or
   * `server/bot/`, exposing them at `/api/bots/<name>`.
   *
   * @default false (auto-activates when files exist in `server/bots/` or `server/bot/`)
   */
  bots?: boolean | BotsOptions

  /**
   * Enable Model Context Protocol (MCP) Edge Servers & Client. Auto-discovers MCP server definition
   * files in `server/mcp/` or `server/mcp.ts`, exposing them at `/mcp` or `/mcp/<name>`.
   *
   * @default false (auto-activates when files exist in `server/mcp/` or `server/mcp.ts`)
   */
  mcp?: boolean | McpOptions

  /**
   * Enable Transactional Email & Dev Mailbox Layer (Tier 2). Pre-built responsive HTML email
   * templates, multi-provider delivery (Cloudflare, Resend, Postmark), and in-browser Dev Mailbox
   * preview in development.
   *
   * @default false
   */
  mail?: boolean | MailOptions

  /**
   * Enable Edge Analytics Dashboard (Tier 2). Privacy-first structured pageview tracking, custom
   * business events, and a pre-built dashboard API backed by Cloudflare Analytics Engine.
   *
   * @default false
   */
  analytics?: boolean | AnalyticsOptions

  /**
   * Enable Multi-Tenancy & Custom Domains Layer (Tier 2). Subdomain routing, custom domains via
   * Cloudflare for SaaS, automated SSL, edge tenant resolution (`useTenant()`), and tenant data
   * isolation.
   *
   * @default false
   */
  multitenant?: boolean | MultitenantOptions

  /**
   * Enable Notifications Layer (Tier 2). Unified in-app feeds, realtime UI push via Durable
   * Objects, browser Web Push (VAPID via Web Crypto), and email alerts.
   *
   * @default false
   */
  notifications?: boolean | NotificationsOptions

  /** Shorthand alias for notifications */
  notify?: boolean | NotificationsOptions

  /**
   * Enable Fate Relay-style normalized data fetching.
   *
   * When `true`, flare will:
   *
   * - Auto-install `@nkzw/fate` and `vue-fate`
   * - Mount a `/fate` batch handler automatically
   * - Add the Fate Vue plugin (SSR hydration included)
   * - Auto-import `useRequest`, `useListView`, `useView`, `useFateClient`
   * - Auto-import everything in `app/fate/` (view selectors)
   *
   * Define your entities and resolvers in `server/fate/views.ts` using the `defineFateViews` helper
   * from `flare/fate`.
   *
   * @default false
   */
  fate?: boolean | FateOptions

  /**
   * Threaded comments and discussion system with D1 persistence, moderation, and reactions.
   *
   * @default false
   */
  comments?: boolean | CommentsOptions

  /**
   * Website-injected `/console` staff & operations workspace plumbing (RBAC guards, composables,
   * and nav builder).
   *
   * @default false
   */
  console?: boolean | ConsoleOptions
}

export type ModuleOptions = FlareOptions

/** Type alias for the Nuxt instance, using official @nuxt/schema Nuxt interface. */
export type NuxtInstance = Nuxt
