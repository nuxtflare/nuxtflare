<script setup lang="ts">
const features = [
  {
    icon: "i-lucide-database",
    color: "text-info",
    bg: "bg-info/10",
    name: "Database",
    description:
      "D1 SQLite with Drizzle ORM, auto-migrations, schema diffing, and Hyperdrive for Postgres.",
  },
  {
    icon: "i-lucide-lock",
    color: "text-primary",
    bg: "bg-primary/10",
    name: "Auth",
    description:
      "Passkeys, OAuth, 2FA, RBAC, organizations, and sealed edge sessions — no Clerk, no extra bill.",
  },
  {
    icon: "i-lucide-hard-drive",
    color: "text-warning",
    bg: "bg-warning/10",
    name: "Storage",
    description:
      "R2 blob storage with $0 egress, Workers KV, edge cache with SWR, and signed upload URLs.",
  },
  {
    icon: "i-lucide-radio",
    color: "text-success",
    bg: "bg-success/10",
    name: "Realtime",
    description:
      "WebSocket rooms, presence, and live cursors backed by Durable Objects with free hibernation.",
  },
  {
    icon: "i-lucide-bot",
    color: "text-secondary",
    bg: "bg-secondary/10",
    name: "AI & Agents",
    description:
      "Stateful streaming agents with Workers AI, Vectorize RAG, MCP servers, and AI Gateway.",
  },
  {
    icon: "i-lucide-workflow",
    color: "text-orange-400",
    bg: "bg-orange-400/10",
    name: "Background Work",
    description:
      "Cloudflare Queues, durable multi-step Workflows, Cron triggers, and background jobs.",
  },
  {
    icon: "i-lucide-mail",
    color: "text-pink-400",
    bg: "bg-pink-400/10",
    name: "Email",
    description:
      "Send transactional email with Vue or Markdown templates. Handle inbound email in a route.",
  },
  {
    icon: "i-lucide-globe",
    color: "text-teal-400",
    bg: "bg-teal-400/10",
    name: "Multi-tenancy",
    description:
      "Subdomain routing, Cloudflare for SaaS custom domains, automated SSL, and tenant isolation.",
  },
  {
    icon: "i-lucide-bar-chart-2",
    color: "text-violet-400",
    bg: "bg-violet-400/10",
    name: "Analytics",
    description:
      "Privacy-first pageview tracking and custom business events via Cloudflare Analytics Engine.",
  },
  {
    icon: "i-lucide-bell",
    color: "text-amber-400",
    bg: "bg-amber-400/10",
    name: "Notifications",
    description:
      "In-app feeds, realtime push via Durable Objects, and browser Web Push with VAPID.",
  },
  {
    icon: "i-lucide-message-circle",
    color: "text-cyan-400",
    bg: "bg-cyan-400/10",
    name: "Comments",
    description: "Threaded comments with reactions, moderation, and D1 persistence out of the box.",
  },
  {
    icon: "i-lucide-shield-alert",
    color: "text-red-400",
    bg: "bg-red-400/10",
    name: "Rate Limiting",
    description:
      "Per-route and per-user rate limiting backed by Cloudflare's native rate limiter or KV.",
  },
  {
    icon: "i-lucide-server",
    color: "text-muted",
    bg: "bg-default",
    name: "Infrastructure",
    description:
      "Durable Objects, Browser Rendering, Cloudflare Images, Secrets Store, and Service Bindings.",
  },
  {
    icon: "i-lucide-terminal",
    color: "text-highlighted",
    bg: "bg-elevated",
    name: "Developer Experience",
    description:
      "nf CLI, local Miniflare dev, TypeScript globals, auto-imports, DevTools panel, and health checks.",
  },
]
</script>

<template>
  <UPageSection
    title="Everything in one module"
    description="Every primitive and feature ready to enable with one line in nuxt.config."
  >
    <div class="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      <UPageCard
        v-for="f in features"
        variant="subtle"
        :key="f.name"
        :title="f.name"
        :icon="f.icon"
        :description="f.description"
        :ui="{
          leading: `flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${f.bg}`,
          leadingIcon: f.color,
        }"
      />
    </div>
  </UPageSection>
</template>
