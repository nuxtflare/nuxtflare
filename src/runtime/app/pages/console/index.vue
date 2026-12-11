<script setup lang="ts">
import { computed, ref } from "vue"

import { definePageMeta, useAsyncData, useRequestURL } from "#imports"

import ConsoleShell from "../../components/ConsoleShell.vue"

definePageMeta({
  layout: false,
})

interface CheckItem {
  id: string
  category: string
  label: string
  status: "ok" | "warn" | "error"
  detail: string
  fix?: string
}

interface OverviewData {
  projectName: string
  mode: "local" | "remote"
  generatedAt: string
  summary: { ok: number; warn: number; error: number }
  enabledFeatures: Array<{ key: string; label: string; enabled: boolean }>
  checks: CheckItem[]
  wranglerConfig: Record<string, unknown>
}

const requestOrigin = import.meta.server ? useRequestURL().origin : ""

const {
  data: overview,
  pending,
  refresh,
} = await useAsyncData<OverviewData>("flare-console-overview", () =>
  $fetch(`${requestOrigin}/__flare/api/console/overview`),
)

const activeTab = ref<"inspector" | "features" | "wrangler">("inspector")

const activeFeatures = computed(
  () => overview.value?.enabledFeatures.filter((f) => f.enabled) ?? [],
)

const inactiveFeatures = computed(
  () => overview.value?.enabledFeatures.filter((f) => !f.enabled) ?? [],
)

const toolbarLinks = computed(() => [
  [
    {
      label: "Inspector",
      icon: "i-lucide-stethoscope",
      badge: overview.value?.checks.length ?? 0,
      active: activeTab.value === "inspector",
      onSelect: () => {
        activeTab.value = "inspector"
      },
    },
    {
      label: "Enabled Features",
      icon: "i-lucide-blocks",
      badge: activeFeatures.value.length,
      active: activeTab.value === "features",
      onSelect: () => {
        activeTab.value = "features"
      },
    },
    {
      label: "Wrangler",
      icon: "i-lucide-file-json",
      active: activeTab.value === "wrangler",
      onSelect: () => {
        activeTab.value = "wrangler"
      },
    },
  ],
])

function statusIcon(status: CheckItem["status"]) {
  if (status === "error") return "i-lucide-x-circle"
  if (status === "warn") return "i-lucide-alert-triangle"
  return "i-lucide-check-circle-2"
}

function statusColor(status: CheckItem["status"]) {
  if (status === "error") return "error"
  if (status === "warn") return "warning"
  return "success"
}
</script>

<template>
  <ConsoleShell title="Overview" :mode="overview?.mode">
    <template #actions>
      <UButton
        size="xs"
        variant="outline"
        color="neutral"
        icon="i-lucide-refresh-cw"
        :loading="pending"
        label="Refresh"
        @click="refresh()"
      />
    </template>

    <template #toolbar>
      <UDashboardToolbar>
        <UNavigationMenu :items="toolbarLinks" highlight class="-mx-1 flex-1" />
      </UDashboardToolbar>
    </template>

    <div class="space-y-6">
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <UCard>
          <div class="text-xs text-muted uppercase tracking-wide">Project</div>
          <div class="mt-1 text-lg font-bold truncate">
            {{ overview?.projectName || "..." }}
          </div>
        </UCard>
        <UCard>
          <div class="text-xs text-muted uppercase tracking-wide">Passed</div>
          <div class="mt-1 text-lg font-bold text-success">
            {{ overview?.summary.ok ?? 0 }}
          </div>
        </UCard>
        <UCard>
          <div class="text-xs text-muted uppercase tracking-wide">Warnings</div>
          <div class="mt-1 text-lg font-bold text-warning">
            {{ overview?.summary.warn ?? 0 }}
          </div>
        </UCard>
        <UCard>
          <div class="text-xs text-muted uppercase tracking-wide">Errors</div>
          <div class="mt-1 text-lg font-bold text-error">
            {{ overview?.summary.error ?? 0 }}
          </div>
        </UCard>
      </div>

      <UCard v-if="activeTab === 'inspector'">
        <template #header>
          <div class="flex items-center justify-between">
            <h2 class="font-semibold text-sm">Config &amp; Doctor Inspector</h2>
            <span class="text-xs text-muted">{{ overview?.checks.length ?? 0 }} checks</span>
          </div>
        </template>

        <div class="divide-y divide-default">
          <div
            v-for="check in overview?.checks ?? []"
            :key="check.id"
            class="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4"
          >
            <div class="flex items-start gap-3 min-w-0">
              <UIcon
                :name="statusIcon(check.status)"
                class="size-4 mt-0.5 shrink-0"
                :class="{
                  'text-success': check.status === 'ok',
                  'text-warning': check.status === 'warn',
                  'text-error': check.status === 'error',
                }"
              />
              <div class="min-w-0">
                <div class="text-sm font-medium">{{ check.label }}</div>
                <div class="text-xs text-muted mt-0.5">{{ check.detail }}</div>
                <div v-if="check.fix" class="mt-1.5">
                  <code class="text-xs px-2 py-0.5 rounded bg-elevated font-mono">
                    {{ check.fix }}
                  </code>
                </div>
              </div>
            </div>
            <UBadge :color="statusColor(check.status)" variant="subtle" size="xs">
              {{ check.status.toUpperCase() }}
            </UBadge>
          </div>
        </div>
      </UCard>

      <div v-else-if="activeTab === 'features'" class="space-y-6">
        <UCard>
          <template #header>
            <h2 class="font-semibold text-sm">Enabled Features ({{ activeFeatures.length }})</h2>
          </template>
          <div class="flex flex-wrap gap-2">
            <UBadge v-for="feat in activeFeatures" :key="feat.key" color="success" variant="subtle">
              {{ feat.label }}
            </UBadge>
          </div>
        </UCard>

        <UCard v-if="inactiveFeatures.length > 0">
          <template #header>
            <h2 class="font-semibold text-sm text-muted">
              Disabled Features ({{ inactiveFeatures.length }})
            </h2>
          </template>
          <div class="flex flex-wrap gap-2">
            <UBadge
              v-for="feat in inactiveFeatures"
              :key="feat.key"
              color="neutral"
              variant="subtle"
            >
              {{ feat.label }}
            </UBadge>
          </div>
        </UCard>
      </div>

      <UCard v-else-if="activeTab === 'wrangler'">
        <template #header>
          <h2 class="font-semibold text-sm">Resolved Wrangler Config (.nuxt/wrangler.json)</h2>
        </template>
        <pre class="text-xs font-mono overflow-x-auto bg-elevated p-4 rounded-lg">{{
          JSON.stringify(overview?.wranglerConfig ?? {}, null, 2)
        }}</pre>
      </UCard>
    </div>
  </ConsoleShell>
</template>
