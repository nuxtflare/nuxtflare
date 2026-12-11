<script setup lang="ts">
const primitives = [
  { name: "D1 SQL", icon: "i-lucide-database" },
  { name: "Workers KV", icon: "i-lucide-zap" },
  { name: "R2 Storage", icon: "i-lucide-hard-drive" },
  { name: "Workers AI", icon: "i-lucide-bot" },
  { name: "Vectorize", icon: "i-lucide-layers" },
  { name: "Durable Objects", icon: "i-lucide-radio" },
  { name: "Queues", icon: "i-lucide-workflow" },
  { name: "Hyperdrive", icon: "i-lucide-gauge" },
  { name: "Cloudflare SaaS", icon: "i-lucide-globe" },
]
</script>

<template>
  <div class="border-b border-default/80 bg-muted/40 py-6">
    <div class="mx-auto max-w-6xl px-4 text-center sm:px-6 lg:px-8">
      <div class="flex flex-wrap items-center justify-center gap-2.5">
        <div
          v-for="p in primitives"
          :key="p.name"
          class="flex items-center gap-1.5 rounded-lg border border-default/80 bg-default px-3 py-1.5 text-xs font-semibold text-toned transition-colors hover:border-primary/40 hover:text-primary"
        >
          <UIcon :name="p.icon" class="h-3.5 w-3.5 text-primary" />
          <span>{{ p.name }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
