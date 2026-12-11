# AGENTS.md — NuxtFlare Engineering & Audit Guide

This file documents NuxtFlare's intentional architecture, conventions, and toolchain behavior so AI agents do not misflag deliberate design choices or reintroduce removed patterns.

---

## 1. Core Architectural Decisions

- **Bring-Your-Own-Routes (`src/runtime/server/routes/` does not exist)**:
  - NuxtFlare intentionally does **not** auto-mount `/api/*` or `/__flare/*` API endpoints.
  - Features and primitives export server utilities, client composables, and `/**` middleware (`auth`, `multitenant`, `analytics`, `ratelimit`). Consuming apps define their own `server/api/` and `server/routes/` handlers.
  - Do **not** flag missing route handlers (for auth, tenants, comments, payments, browser, vectorize, analytics, etc.) as "half-built" or "unimplemented".
- **Native NuxtFlare Auth**:
  - Edge-native D1 + sealed cookie + KV auth under `src/runtime/server/utils/auth/`, re-exported via `src/runtime/auth.ts` (`nuxtflare/auth` / `#nuxtflare/auth`).
  - `better-auth` and `nuxt-auth-utils` were completely removed. Never reintroduce them.
- **No CMS or Store Modules**:
  - Both were intentionally removed. Do not add CMS/Store types, schemas, or docs.
- **App-Owned Drizzle Schemas (`flare/db/` & `#db`, not `server/db/`)**:
  - Developers define Drizzle tables in `flare/db/schema/` (aliased as `#db` / `#db/`).
  - `server/` is strictly for Nitro HTTP handlers, tasks, workflows, queues, agents, bots, MCP, and email handlers.
  - Build-time `flare/schema` generators were removed; runtime utilities resolve table names via `resolveTableName` / `resolveAuthTableName` and `#flare/schema`.
- **Schema vs. Validation Naming**:
  - Keep `schema` for Drizzle tables (`#flare/schema`) and `dz` for Drizzle-Zod (`#flare/db/zod`). Do not rename `schema` to `tables`.
  - Use `bodySchema` / `querySchema` / `inputSchema` for per-route Zod validators so they don't shadow `schema`.
- **CLI-Only Production Migrations**:
  - `migrateOnBuild` / `FLARE_MIGRATE_ON_BUILD` were intentionally removed from `src/core/d1-migrate.ts`. Only dev `autoMigrate` runs on `ready`; production migrations run explicitly via `nf db migrate`.

---

## 2. Intentional Patterns (Not Bugs)

- **Build-time warnings instead of throws for secrets (`NUXT_SESSION_PASSWORD`, Stripe, VAPID)**:
  - In Cloudflare Workers, secrets are injected at runtime via `wrangler secret put` / `nf secret push`, not present during `nuxt build`. Failing builds when secrets are absent in `.env` would break standard CI/Cloudflare deployments.
- **Server `runtimeConfig` for secrets**:
  - Non-`public` `nuxt.options.runtimeConfig` is strictly server-only in Nuxt and never serialized to the client.
- **`src/runtime/service.ts` (`https://service<path>`)**:
  - Standard Cloudflare Service Binding (`Fetcher.fetch`) dummy origin; the hostname is ignored by Workers and routed directly to the bound Worker.
- **`src/runtime/hyperdrive.ts` credential getters**:
  - Mirrors Cloudflare's native server-only `Hyperdrive` binding API (`connectionString`, `host`, `port`, `user`, `password`, `database`).
- **`src/runtime/server/plugins/queue.ts` & `email-inbound.ts`**:
  - Intentionally do **not** swallow errors from user handlers — rejecting the `cloudflare:queue` / `cloudflare:email` hook is required so Cloudflare retries/DLQs failed batches or bounces failed emails.
- **`src/runtime/server/plugins/agents.ts`**:
  - Importing `#flare/agents-registry` runs top-level `defineAgent(...)` registrations; an empty plugin body is intentional.
- **`touchDeviceSession()` in `src/runtime/server/utils/auth/session.ts`**:
  - Throttled to once every 15 minutes via `lastActiveUpdated` stored in the sealed cookie and executed non-blockingly via `ctx.waitUntil(...)`.
- **Synthetic `*_LOCAL_DEV` IDs & `src/dev/wrangler.ts` Postgres fallback**:
  - Used only for local Miniflare / dev `wrangler.json` generation when remote resource IDs or `DATABASE_URL` are not configured.
- **`src/utils/schema-diff.ts` (`node:sqlite`)**:
  - Build-time / CLI-only (`nf db diff` / `nf doctor`), never bundled into Cloudflare Workers.
- **`packages.json` `typescript: ^7.0.2`**:
  - Intentional (`tsgo` / TypeScript 7 preview in Vite+ / Nuxt 5 toolchain), not a typo.
- **`docs/` `[NUXT_B9001]` `externals` warning**:
  - `src/core/nitro.ts` does not set `nitroConfig.externals`. Any remaining `[NUXT_B9001]` warning in `docs/` comes from upstream Nuxt modules (`@nuxt/icon`, `@nuxtjs/color-mode`, `@nuxtjs/mdc`).

---

## 3. Toolchain & Verification

- **Format, lint & typecheck root module (`src/`)**:
  - `vp check` (or `vp lint --type-check`)
  - Root `vite.config.ts` intentionally ignores `playground/**` in `lint` because `playground/` and `docs/` are standalone Nuxt 5 apps with their own `.nuxt/tsconfig.json` auto-imports.
- **Typecheck Nuxt apps**:
  - `nuxi prepare playground && nuxi typecheck playground`
  - `nuxi prepare docs && nuxi typecheck docs`
- **Build & declarations**:
  - `unbuild` + `tsc --emitDeclarationOnly --declaration --declarationMap false --outDir dist --project tsconfig.json` + `vue-tsc --noEmit -p tsconfig.json`
- **Tests**:
  - `vp test run`
- **Git**:
  - Never run `git push` unless explicitly instructed by the user.
