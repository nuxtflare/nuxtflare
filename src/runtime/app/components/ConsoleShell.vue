<script setup lang="ts">
import { computed } from "vue"

import { useRoute, useRouter } from "#imports"

const props = withDefaults(
  defineProps<{
    title: string
    mode?: "local" | "remote"
  }>(),
  {
    mode: "local",
  },
)

const route = useRoute()
const router = useRouter()

const sections = [
  { label: "Overview", to: "/_flare/console", icon: "i-lucide-layout-dashboard" },
  { label: "Databases (D1)", to: "/_flare/console/databases", icon: "i-lucide-database" },
  { label: "KV Storage", to: "/_flare/console/kv", icon: "i-lucide-layers" },
  { label: "Blob", to: "/_flare/console/blob", icon: "i-lucide-hard-drive" },
  { label: "Queues", to: "/_flare/console/queues", icon: "i-lucide-workflow" },
  { label: "Email", to: "/_flare/console/email", icon: "i-lucide-mail" },
  { label: "Secrets & Env", to: "/_flare/console/secrets", icon: "i-lucide-key-round" },
]

const navigation = computed(() => [
  [
    {
      type: "label" as const,
      label: "Cloudflare & App",
    },
    ...sections.map((s) => ({
      label: s.label,
      icon: s.icon,
      to: s.to,
      active: route.path === s.to,
    })),
  ],
])
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar
      resizable
      collapsible
      :ui="{ header: 'border-b border-default', footer: 'border-t border-default' }"
    >
      <template #header="{ collapsed }">
        <div class="flex items-center justify-between w-full">
          <NuxtLink to="/_flare/console" class="flex items-center gap-2.5 min-w-0">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 512 342"
              class="w-9 h-6 shrink-0"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="nfShellPeak" x1="10%" y1="95%" x2="70%" y2="10%">
                  <stop offset="0%" stop-color="#0891B2" />
                  <stop offset="45%" stop-color="#10B981" />
                  <stop offset="100%" stop-color="#34D399" />
                </linearGradient>
                <linearGradient id="nfShellFoldLeft" x1="0%" y1="50%" x2="100%" y2="50%">
                  <stop offset="0%" stop-color="#064E3B" stop-opacity="0.65" />
                  <stop offset="100%" stop-color="#10B981" stop-opacity="0" />
                </linearGradient>
                <linearGradient id="nfShellFoldMid" x1="100%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stop-color="#064E3B" stop-opacity="0.55" />
                  <stop offset="100%" stop-color="#10B981" stop-opacity="0" />
                </linearGradient>
                <linearGradient id="nfShellRibbon" x1="15%" y1="65%" x2="94%" y2="42%">
                  <stop offset="0%" stop-color="#0D9488" />
                  <stop offset="28%" stop-color="#10B981" />
                  <stop offset="48%" stop-color="#4ADE80" />
                  <stop offset="68%" stop-color="#F59E0B" />
                  <stop offset="86%" stop-color="#F97316" />
                  <stop offset="100%" stop-color="#EA580C" />
                </linearGradient>
                <linearGradient id="nfShellCloud" x1="0%" y1="30%" x2="100%" y2="70%">
                  <stop offset="0%" stop-color="#EA580C" />
                  <stop offset="46%" stop-color="#FBBF24" />
                  <stop offset="80%" stop-color="#F97316" />
                  <stop offset="100%" stop-color="#EA580C" />
                </linearGradient>
              </defs>
              <path
                d="M 218 118 A 88 84 0 0 1 366 138"
                fill="none"
                stroke="url(#nfShellCloud)"
                stroke-width="44"
                stroke-linecap="butt"
              />
              <path
                d="M 88 254 L 176 124 Q 188 108 200 124 L 244 186"
                fill="none"
                stroke="url(#nfShellPeak)"
                stroke-width="44"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <path
                d="M 216 146 L 244 186"
                fill="none"
                stroke="url(#nfShellFoldMid)"
                stroke-width="44"
                stroke-linecap="butt"
              />
              <path
                d="M 92 254 L 182 254 Q 198 254 210 238 L 256 172 Q 268 156 282 172 L 336 244 Q 354 264 382 262 A 58 56 0 0 0 366 138"
                fill="none"
                stroke="url(#nfShellRibbon)"
                stroke-width="44"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <path
                d="M 92 254 L 166 254"
                fill="none"
                stroke="url(#nfShellFoldLeft)"
                stroke-width="44"
                stroke-linecap="round"
              />
            </svg>
            <div v-if="!collapsed" class="truncate">
              <div class="font-bold leading-none tracking-tight">NuxtFlare Console</div>
              <div class="text-[10px] text-muted font-mono mt-0.5">DEV WORKSPACE</div>
            </div>
          </NuxtLink>
        </div>
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu orientation="vertical" :items="navigation" :collapsed="collapsed" />
      </template>

      <template #footer="{ collapsed }">
        <div v-if="!collapsed" class="flex items-center justify-between w-full gap-2">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-arrow-left"
            label="Back to App"
            @click="router.push('/')"
          />
          <span class="text-[11px] text-muted font-mono">Shift+Alt+C</span>
        </div>
        <div v-else class="w-full flex justify-center">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-arrow-left"
            @click="router.push('/')"
          />
        </div>
      </template>
    </UDashboardSidebar>

    <slot name="panels">
      <UDashboardPanel>
        <template #header>
          <UDashboardNavbar :title="props.title">
            <template #leading>
              <UDashboardSidebarCollapse />
            </template>
            <template #right>
              <slot name="actions" />
              <UBadge color="primary" variant="subtle">
                {{ props.mode === "remote" ? "Remote CF" : "Local Dev" }}
              </UBadge>
            </template>
          </UDashboardNavbar>
          <slot name="toolbar" />
        </template>

        <template #body>
          <div class="p-6">
            <slot />
          </div>
        </template>
      </UDashboardPanel>
    </slot>
  </UDashboardGroup>
</template>
