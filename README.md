# NuxtFlare

> The Zero-Config Edge Platform for Nuxt 5+ & Cloudflare.

[![npm version](https://img.shields.io/npm/v/flare.svg)](https://www.npmjs.com/package/flare)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

**NuxtFlare** bridges Nuxt 5+ and Cloudflare Workers into a zero-config developer experience: automatic `wrangler.json` generation, typed auto-imports, file-based edge primitives, Drizzle ORM schema discovery, and full-stack feature layers.

Documentation: [https://nuxtflare.mrkaashee.workers.dev](https://nuxtflare.mrkaashee.workers.dev)

---

## Shipped Scope

### ⚡ Edge Primitives

- **Database (`db` / `d1`)**: Native Cloudflare D1 with `flare/db/schema/` Drizzle ORM auto-discovery, multi-database support, `#flare/schema`, `#flare/db/zod` (`dz`), migrations, and seeding.
- **Key-Value (`kv`)**: Edge key-value storage with typed `kv` auto-imports and multi-namespace bindings.
- **Blob Storage (`blob` / `r2`)**: Cloudflare R2 asset and file storage with multipart and resumable uploads.
- **Edge Cache (`cache`)**: Multi-region caching with `rememberCache`, `defineCachedFunction`, SWR, and semantic tag purging (`purgeCacheTag`).
- **Edge AI & Vectorize (`ai`, `vectorize`)**: Workers AI inference and streaming (`ai`), AI Gateway routing, Vectorize embeddings, and AutoRAG helpers.
- **Queues & Workflows (`queue`, `workflows`)**: Cloudflare Queues (`server/queues/`) and durable multi-step Cloudflare Workflows (`server/workflows/`).
- **Durable Objects & Cron (`do`, `cron`, `jobs`)**: File-based Durable Objects (`server/durable-objects/`), scheduled tasks (`server/tasks/`), and background jobs (`server/jobs/`).
- **Browser Rendering (`browser`)**: Headless Chromium screenshots, PDFs, crawling, and OG social cards via Cloudflare Browser Rendering.
- **Email (`email`)**: Outbound email sending and Cloudflare Inbound Email handlers (`server/email/`).
- **Analytics & Rate Limiting (`analytics`, `ratelimit`)**: Cloudflare Analytics Engine telemetry and edge rate limiting.
- **Hyperdrive (`hyperdrive`)**: Pooled connections to external PostgreSQL and MySQL databases.

### 🧩 Features & Composable Apps

- **AI Agents & MCP (`agents`, `mcp`)**: File-based stateful agents (`server/agents/`), global tool registry (`server/tools/`), and zero-config MCP servers (`server/mcp/`).
- **Bots (`bots`)**: Zero-config webhook bot handlers (`server/bots/`) for Discord, Slack, Telegram, GitHub, and custom platforms.
- **Auth (`auth`)**: Edge authentication on D1 & KV featuring email/OTP/magic-link passwordless login, OAuth, WebAuthn passkeys, enterprise SSO (SAML & OIDC), 2FA/TOTP, organizations, impersonation, RBAC, and API tokens.
- **Comments (`comments`)**: Threaded discussions with materialized path hierarchy, reactions, reporting, adult-content and flood moderation, batch moderation APIs, and `<QComments />`.
- **Payments (`payments`)**: Checkout, customer portals, usage metering, and verified webhooks for **Stripe**, **Paddle**, and **Polar**.
- **Mail & Notifications (`mail`, `notifications`)**: Suppression/bounce management, one-click unsubscribe, in-app notification feeds, and Web Push (VAPID via Web Crypto).
- **Realtime (`realtime`)**: WebSockets, room broadcasts, state sync, and presence powered by Durable Objects.
- **Multi-Tenancy (`multitenant`)**: Tenant subdomains, custom domains via Cloudflare for SaaS, and SSL verification.
- **Fate (`fate`)**: Reactive data client integration (`@nkzw/fate` / `vue-fate`).
- **Console & Studio (`console`, `studio`)**: Integrated management console and Drizzle database studio.

---

## Quick Start

### 1. Install

```bash
vp add nuxtflare
# or
pnpm add nuxtflare
```

### 2. Configure

Enable the primitives and features you need in `nuxt.config.ts`:

```ts [nuxt.config.ts]
export default defineNuxtConfig({
  modules: ["nuxtflare"],

  flare: {
    // Edge Primitives
    db: true,
    blob: true,
    kv: true,
    cache: true,
    ai: true,
    realtime: true,

    // Features & Apps
    auth: true,
    comments: {
      moderation: {
        blockAdultContent: true,
        maxLinks: 2,
        action: "reject", // "reject" | "quarantine"
      },
    },
    payments: true,
    notifications: true,

    // Optional Table Naming
    tablePrefix: "app_",
    tables: {
      user: "accounts",
    },
  },
})
```

---

## Usage Examples

### 1. Turnkey Threaded Comments (`<QComments />`)

```vue [pages/posts/[slug].vue]
<script setup lang="ts">
const route = useRoute()
</script>

<template>
  <article>
    <h1>My Post</h1>
    <QComments :target-urn="`urn:blog:${route.params.slug}`" />
  </article>
</template>
```

### 2. Server Event Handlers

Cloudflare bindings, Drizzle `db`, `schema`, and `dz` are auto-imported in server routes:

```ts [server/api/example.get.ts]
export default defineEventHandler(async () => {
  await kv.set("greeting", "Hello from the edge!")

  const users = await db.select().from(schema.user)

  const summary = await ai.run("@cf/meta/llama-3.1-8b-instruct", {
    prompt: "Summarize edge computing in 5 words",
  })

  return { greeting: await kv.get("greeting"), users, summary }
})
```

### 3. Server Comments API

```ts [server/api/moderate.post.ts]
import { batchModerateComments } from "#flare/comments/server"

export default defineEventHandler(async (event) => {
  return await batchModerateComments(
    {
      ids: ["cm_1", "cm_2"],
      action: "approve",
    },
    event,
  )
})
```

---

## Subpath Exports

| Import Path                                                 | Purpose                                                                    |
| ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| `nuxtflare`                                                 | Nuxt module entry & configuration types                                    |
| `#flare/server`                                             | Server runtime utilities & Cloudflare binding helpers                      |
| `#flare/auth`                                               | Auth server/client utilities                                               |
| `#flare/comments` / `#flare/comments/server`                | Comments composables & server moderation utilities                         |
| `#flare/payments`                                           | Stripe, Paddle & Polar billing helpers                                     |
| `#flare/realtime` / `#flare/realtime/server`                | Realtime client composables & room helpers                                 |
| `#flare/storage` / `#flare/storage/server`                  | R2 & resumable upload helpers                                              |
| `#flare/notifications` / `#flare/vapid`                     | Notification & Web Push VAPID utilities                                    |
| `#flare/workflows` / `#flare/durable-object` / `#flare/mcp` | Workflow, DO, and MCP helpers                                              |
| `#flare/fate`                                               | Fate reactive client integration                                           |
| `#flare/test-utils`                                         | Edge mock bindings (`createMockD1Database`, `createEdgeTestContext`, etc.) |

---

## CLI Tools (`nf` / `flare`)

```bash
# Diagnostics for bindings, migrations, schemas, and primitives
vpx nf doctor
vpx nf doctor --remote

# Database schema & migration workflows
vpx nf db list
vpx nf db generate
vpx nf db diff
vpx nf db migrate
vpx nf db push
vpx nf db seed

# Secrets, KV, Storage, Logs, Tunnel & Deploy
vpx nf secret push
vpx nf kv list
vpx nf storage list
vpx nf deploy
```

---

## License

[MIT](./LICENSE)
