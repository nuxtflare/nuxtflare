<script setup lang="ts">
const navigation = [
  [
    {
      label: "Overview",
      to: "/",
      icon: "i-lucide-layout-dashboard",
    },
  ],
  [
    {
      type: "label" as const,
      label: "Headless Composables & Edge APIs",
    },
    {
      label: "Dev Console (Shift+Alt+C)",
      to: "/_flare/console",
      icon: "i-lucide-terminal",
    },
    {
      label: "Database (D1 & Drizzle)",
      to: "/composables/db",
      icon: "i-lucide-table",
    },
    {
      label: "KV Storage (useKV)",
      to: "/composables/kv",
      icon: "i-lucide-database",
    },
    {
      label: "Workers AI (useAI)",
      to: "/composables/ai",
      icon: "i-lucide-sparkles",
    },
  ],
]
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar resizable collapsible>
      <template #header="{ collapsed }">
        <div class="flex items-center justify-between w-full">
          <NuxtLink to="/" class="flex items-center gap-2.5 min-w-0">
            <div
              class="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white font-black text-lg shadow-sm shrink-0"
            >
              Q
            </div>
            <div v-if="!collapsed" class="truncate">
              <div class="font-bold leading-none tracking-tight">NuxtFlare</div>
              <div class="text-[10px] text-gray-500 dark:text-gray-400 font-mono mt-0.5">
                HEADLESS EDGE MODULE
              </div>
            </div>
          </NuxtLink>
          <UDashboardSidebarCollapse v-if="!collapsed" class="ms-auto" />
        </div>
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu orientation="vertical" :items="navigation" :collapsed="collapsed" />
      </template>

      <template #footer="{ collapsed }">
        <div v-if="!collapsed" class="w-full text-xs text-gray-500 dark:text-gray-400">
          <div class="flex items-center justify-between">
            <span class="inline-flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Cloudflare Edge
            </span>
          </div>
        </div>
        <div v-else class="w-full flex justify-center">
          <span
            class="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"
            title="Cloudflare Edge Active"
          />
        </div>
      </template>
    </UDashboardSidebar>

    <slot />
  </UDashboardGroup>
</template>
