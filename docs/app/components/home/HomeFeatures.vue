<script setup lang="ts">
const groups = [
  {
    label: "Database",
    icon: "i-lucide-database",
    color: "text-info",
    features: [
      { name: "D1 SQLite (Drizzle ORM)", icon: "i-lucide-database" },
      { name: "Auto Migrations", icon: "i-lucide-git-branch" },
      { name: "Schema Diffing", icon: "i-lucide-diff" },
      { name: "Seed & Reset CLI", icon: "i-lucide-terminal" },
      { name: "Hyperdrive (Postgres)", icon: "i-lucide-gauge" },
      { name: "Zod Validation", icon: "i-lucide-shield-check" },
    ],
  },
  {
    label: "Auth",
    icon: "i-lucide-lock",
    color: "text-primary",
    features: [
      { name: "Email & Password", icon: "i-lucide-mail" },
      { name: "Passkeys (WebAuthn)", icon: "i-lucide-fingerprint" },
      { name: "OAuth (GitHub, Google…)", icon: "i-lucide-link" },
      { name: "TOTP 2FA", icon: "i-lucide-shield" },
      { name: "RBAC & Permissions", icon: "i-lucide-users" },
      { name: "Organizations & Teams", icon: "i-lucide-building-2" },
      { name: "Impersonation", icon: "i-lucide-user-round-cog" },
      { name: "Passwordless Magic Link", icon: "i-lucide-wand-sparkles" },
      { name: "Sealed Edge Sessions", icon: "i-lucide-cookie" },
    ],
  },
  {
    label: "Storage",
    icon: "i-lucide-hard-drive",
    color: "text-warning",
    features: [
      { name: "R2 Blob ($0 Egress)", icon: "i-lucide-hard-drive" },
      { name: "Workers KV", icon: "i-lucide-zap" },
      { name: "Edge Cache (SWR)", icon: "i-lucide-refresh-cw" },
      { name: "Signed Upload URLs", icon: "i-lucide-upload" },
      { name: "Image Transforms", icon: "i-lucide-image" },
    ],
  },
  {
    label: "Realtime",
    icon: "i-lucide-radio",
    color: "text-success",
    features: [
      { name: "WebSocket Rooms", icon: "i-lucide-radio" },
      { name: "Presence & Cursors", icon: "i-lucide-mouse-pointer-2" },
      { name: "DO Hibernation", icon: "i-lucide-moon" },
      { name: "Server-Sent Events", icon: "i-lucide-activity" },
      { name: "Broadcast API", icon: "i-lucide-megaphone" },
    ],
  },
  {
    label: "AI & Agents",
    icon: "i-lucide-bot",
    color: "text-secondary",
    features: [
      { name: "Stateful DO Agents", icon: "i-lucide-bot" },
      { name: "Workers AI (LLMs)", icon: "i-lucide-cpu" },
      { name: "Vectorize (RAG)", icon: "i-lucide-layers" },
      { name: "Streaming Chat (useAgentChat)", icon: "i-lucide-message-square" },
      { name: "MCP Servers", icon: "i-lucide-plug" },
      { name: "AI Gateway", icon: "i-lucide-network" },
      { name: "Bots & Webhooks", icon: "i-lucide-webhook" },
    ],
  },
  {
    label: "Background Work",
    icon: "i-lucide-workflow",
    color: "text-orange-400",
    features: [
      { name: "Cloudflare Queues", icon: "i-lucide-layers" },
      { name: "Durable Workflows", icon: "i-lucide-git-pull-request" },
      { name: "Cron Triggers", icon: "i-lucide-clock" },
      { name: "Background Jobs", icon: "i-lucide-play-circle" },
    ],
  },
  {
    label: "Email",
    icon: "i-lucide-mail",
    color: "text-pink-400",
    features: [
      { name: "Transactional Email", icon: "i-lucide-send" },
      { name: "Vue & Markdown Templates", icon: "i-lucide-file-text" },
      { name: "Inbound Email Handlers", icon: "i-lucide-inbox" },
      { name: "Dev Mailbox Preview", icon: "i-lucide-eye" },
      { name: "Multi-Provider (CF / Resend)", icon: "i-lucide-plug-2" },
    ],
  },
  {
    label: "App Layer",
    icon: "i-lucide-layout-dashboard",
    color: "text-teal-400",
    features: [
      { name: "Analytics Engine", icon: "i-lucide-bar-chart-2" },
      { name: "Multi-tenancy & Custom Domains", icon: "i-lucide-globe" },
      { name: "Web Push Notifications", icon: "i-lucide-bell" },
      { name: "In-App Notifications", icon: "i-lucide-bell-ring" },
      { name: "Comments & Reactions", icon: "i-lucide-message-circle" },
      { name: "Rate Limiting", icon: "i-lucide-shield-alert" },
      { name: "Edge PWA", icon: "i-lucide-smartphone" },
      { name: "SEO & Sitemap", icon: "i-lucide-search" },
    ],
  },
  {
    label: "Infrastructure",
    icon: "i-lucide-server",
    color: "text-muted",
    features: [
      { name: "Durable Objects", icon: "i-lucide-box" },
      { name: "Browser Rendering", icon: "i-lucide-chrome" },
      { name: "Cloudflare Images", icon: "i-lucide-image" },
      { name: "Secrets Store", icon: "i-lucide-key-round" },
      { name: "Service Bindings", icon: "i-lucide-link-2" },
      { name: "Version Metadata", icon: "i-lucide-tag" },
      { name: "Cloudflare for SaaS", icon: "i-lucide-cloud" },
    ],
  },
  {
    label: "Developer Experience",
    icon: "i-lucide-terminal",
    color: "text-highlighted",
    features: [
      { name: "nf CLI", icon: "i-lucide-terminal" },
      { name: "Local Miniflare Dev", icon: "i-lucide-laptop" },
      { name: "TypeScript Globals", icon: "i-lucide-braces" },
      { name: "Auto-imports", icon: "i-lucide-wand-2" },
      { name: "Nuxt DevTools Panel", icon: "i-lucide-wrench" },
      { name: "Doctor & Health Check", icon: "i-lucide-stethoscope" },
      { name: "Preview Deployments", icon: "i-lucide-git-branch-plus" },
    ],
  },
]
</script>

<template>
  <section class="border-b border-default/80 py-14 lg:py-20">
    <UContainer>
      <div class="mx-auto max-w-2xl text-center">
        <h2 class="text-3xl font-extrabold tracking-tight sm:text-4xl">
          Everything in one module
        </h2>
        <p class="mt-3 text-base text-muted">
          Every primitive, feature, and tool NuxtFlare ships — ready to enable with one line in nuxt.config.
        </p>
      </div>

      <div class="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
        <div
          v-for="group in groups"
          :key="group.label"
          class="rounded-2xl border border-default bg-elevated/60 p-5"
        >
          <div class="mb-4 flex items-center gap-2">
            <UIcon :name="group.icon" class="h-4 w-4 shrink-0" :class="group.color" />
            <span class="text-sm font-bold tracking-tight" :class="group.color">{{group.label}}</span>
          </div>
          <ul class="space-y-2">
            <li
              v-for="f in group.features"
              :key="f.name"
              class="flex items-center gap-2 text-xs text-toned"
            >
              <UIcon :name="f.icon" class="h-3.5 w-3.5 shrink-0 text-muted" />
              <span>{{f.name}}</span>
            </li>
          </ul>
        </div>
      </div>
    </UContainer>
  </section>
</template>
