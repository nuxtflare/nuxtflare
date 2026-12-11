<script setup lang="ts">
const features = [
  {
    icon: "i-lucide-database",
    color: "bg-info/10 text-info",
    badge: "Auto-Migrated",
    title: "D1 + Drizzle ORM",
    description:
      "Serverless SQLite replicated globally. Define schemas in flare/db/ with ambient types and Zod validation.",
    code: "await db.select().from(schema.users)",
  },
  {
    icon: "i-lucide-lock",
    color: "bg-primary/10 text-primary",
    badge: "Zero SaaS Cost",
    title: "Edge Auth & Passkeys",
    description:
      "Passkeys, OAuth, TOTP 2FA, KV sessions, and multi-tenant organizations built on your own D1 + KV.",
    code: "const { user, loggedIn } = useAuth()",
  },
  {
    icon: "i-lucide-hard-drive",
    color: "bg-warning/10 text-warning",
    badge: "$0 Egress",
    title: "R2 Storage & KV Cache",
    description:
      "S3-compatible object storage with zero bandwidth fees and <1ms distributed key-value caching.",
    code: "await blob.put(key, file) / kv.get(key)",
  },
  {
    icon: "i-lucide-radio",
    color: "bg-success/10 text-success",
    badge: "Hibernation",
    title: "Realtime WebSockets",
    description:
      "Stateful rooms powered by Durable Objects. Idle connections hibernate at 0 CPU cost.",
    code: "await broadcastToRoom('room', 'event', data)",
  },
  {
    icon: "i-lucide-bot",
    color: "bg-secondary/10 text-secondary",
    badge: "Workers AI",
    title: "Stateful AI Agents",
    description:
      "Streaming LLM chat, persistent DO memory, Vectorize RAG, and direct D1 tool calling.",
    code: "useAgentChat({ agent: 'assistant', stream: true })",
  },
  {
    icon: "i-lucide-mail",
    color: "bg-primary/10 text-primary",
    badge: "All-in-One",
    title: "Email, Queues & SaaS",
    description:
      "Transactional email, background jobs, Web Push, and automated custom domains with SSL.",
    code: "await queue.send(payload) / sendMail(...)",
  },
]
</script>

<template>
  <section class="border-b border-default/80 py-14 lg:py-20">
    <div class="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
      <div class="mx-auto max-w-2xl text-center">
        <h2 class="text-3xl font-extrabold tracking-tight sm:text-4xl">
          Everything You Need, Wired In
        </h2>
        <p class="mt-3 text-base text-muted">
          One Nuxt module. Ambient TypeScript globals. Local Miniflare dev out of the box.
        </p>
      </div>

      <div class="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        <UCard
          v-for="f in features"
          :key="f.title"
          variant="subtle"
          class="flex flex-col justify-between transition-all hover:border-primary/40"
        >
          <div>
            <div class="mb-3.5 flex items-center justify-between">
              <div class="flex h-10 w-10 items-center justify-center rounded-xl" :class="f.color">
                <UIcon :name="f.icon" class="h-5 w-5" />
              </div>
              <UBadge color="neutral" variant="subtle" size="xs">{{ f.badge }}</UBadge>
            </div>

            <h3 class="text-lg font-bold tracking-tight">{{ f.title }}</h3>
            <p class="mt-1.5 text-sm leading-relaxed text-toned">{{ f.description }}</p>
          </div>

          <div
            class="mt-4 truncate rounded-lg border border-default bg-elevated px-3 py-2 font-mono text-[11px] text-primary"
          >
            {{ f.code }}
          </div>
        </UCard>
      </div>
    </div>
  </section>
</template>
