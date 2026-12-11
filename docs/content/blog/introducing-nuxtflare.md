---
title: Introducing NuxtFlare v0.1 — The Full-Stack Edge Platform for Nuxt
description: Wire Cloudflare D1, Drizzle ORM, Auth, R2, KV, Realtime, Email, and AI Agents into Nuxt 5 with zero boilerplate and local Miniflare dev.
date: 2026-12-11
image: /images/blog/introducing-nuxtflare.svg
badge:
  label: Release
  color: primary
authors:
  - name: mrkaashee
    description: Creator of NuxtFlare
    to: https://github.com/mrkaashee
    avatar:
      src: https://github.com/mrkaashee.png
      alt: mrkaashee
---

Today we're releasing **NuxtFlare v0.1** — a zero-config, full-stack edge platform built natively for **Nuxt 5** and **Cloudflare Workers**.

Instead of stitching together separate SaaS vendors for auth, databases, object storage, caching, and WebSockets, NuxtFlare wires every Cloudflare primitive directly into your Nuxt app on your own Cloudflare account.

## What's in v0.1

- **D1 + Bundled Drizzle ORM**: Define your schemas in `flare/db/` and get ambient `db`, `schema`, `dz` (Drizzle-Zod), and zero-config migrations via `nf db`.
- **Edge-Native Auth**: Passkeys (WebAuthn), OAuth, TOTP 2FA, KV-backed sessions, and multi-tenant organizations — stored in your own D1 and KV.
- **R2 Storage & KV Cache**: Zero-egress object storage (`blob`) and sub-millisecond edge caching (`kv` / `defineCachedFunction`).
- **Realtime & Durable Objects**: Room pub/sub, presence, and WebSocket hibernation with zero idle CPU cost.
- **Workers AI & Agents**: Stateful AI agents with persistent memory, Vectorize RAG, and tool calling.
- **Edge Email, Queues & Cron**: Transactional mail, background jobs, and scheduled tasks with local Miniflare 4 emulation.

## Get Started in 60 Seconds

```bash
vp add nuxtflare
```

Enable the primitives you need in `nuxt.config.ts`:

```ts [nuxt.config.ts]
export default defineNuxtConfig({
  modules: ["nuxtflare"],
  flare: {
    db: true,
    auth: true,
    blob: true,
    kv: true,
    realtime: true,
    agents: true,
  },
})
```

Run `vp dev` to start local Miniflare 4 emulation immediately — no remote Cloudflare credentials required until you deploy with `nf deploy`.

## What's Next

We're focused on expanding templates, refining the NuxtFlare Console, and publishing deep-dive guides for multi-database D1 setups, Durable Object agents, and Cloudflare for SaaS multi-tenancy.

Have feedback or want to contribute? [Star NuxtFlare on GitHub](https://github.com/nuxtflare/nuxtflare) or dive into the [Getting Started docs](/docs/getting-started).
