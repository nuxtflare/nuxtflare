<script setup lang="ts">
import { useRoute } from "vue-router"

const props = defineProps<{
  title: string
  description?: string
  icon?: string
  badge?: string
}>()

const route = useRoute()
</script>

<template>
  <UDashboardPanel>
    <UDashboardNavbar :title="props.title">
      <template #trailing>
        <UBadge variant="subtle" color="neutral" class="font-mono text-xs hidden sm:flex">
          {{ route.path }}
        </UBadge>
      </template>
      <template #right>
        <slot name="actions" />
        <UButton
          to="/_flare/console"
          icon="i-lucide-terminal"
          color="neutral"
          variant="ghost"
          size="xs"
          label="Console"
        />
        <UButton
          to="https://nuxtflare.nuxtflare.workers.dev"
          target="_blank"
          icon="i-lucide-external-link"
          trailing
          color="neutral"
          variant="outline"
          size="xs"
          label="Docs"
          class="hidden sm:flex"
        />
      </template>
    </UDashboardNavbar>

    <div
      v-if="props.description"
      class="px-4 sm:px-6 py-3 border-b border-default bg-elevated/50 text-xs text-muted"
    >
      {{ props.description }}
    </div>

    <div class="flex-1 overflow-y-auto p-4 sm:p-6">
      <div class="max-w-5xl mx-auto w-full">
        <slot />
      </div>
    </div>
  </UDashboardPanel>
</template>
