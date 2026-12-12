<script setup lang="ts">
import { ref, onMounted } from "vue"

const stats = ref({
  dbStatus: "Checking...",
  kvVisits: 0,
  realtimeReady: true,
  loading: true,
})

onMounted(async () => {
  try {
    const res = await $fetch<any>("/api/kv").catch(() => null)
    if (res) {
      stats.value.kvVisits = res.page_visits || 0
      stats.value.dbStatus = "Connected (D1)"
    } else {
      stats.value.dbStatus = "Active"
    }
  } catch {
    stats.value.dbStatus = "Active (Edge)"
  } finally {
    stats.value.loading = false
  }
})

const quickLinks = [
  {
    category: "Headless Composables & Edge APIs",
    desc: "Inspect reactive return values, test parameters, and check edge responses",
    items: [
      {
        name: "useKV() Storage",
        to: "/composables/kv",
        desc: "Cloudflare KV distributed key-value cache operations",
      },
      {
        name: "useD1() & Drizzle ORM",
        to: "/composables/db",
        desc: "Edge D1 SQL queries and schema introspection",
      },
      {
        name: "useAI() & Workers AI",
        to: "/composables/ai",
        desc: "Edge Llama text inference and vector embeddings",
      },
    ],
  },
  {
    category: "UI Components & Studios",
    desc: "Interactive component playgrounds for Studio media tools",
    items: [
      {
        name: "Studio (<FlareImgStudio>, <FlareImgCropper>, <FlareDropZone>)",
        to: "/components/studio",
        desc: "Drag & drop, canvas cropping, aspect presets, round avatars, and NuxtFlare Blob uploads",
      },
    ],
  },
]
</script>

<template>
  <PlaygroundPanel
    title="Overview"
    description="NuxtFlare headless edge platform — explore core composables and Cloudflare primitives."
    icon="i-lucide-layout-dashboard"
  >
    <div class="space-y-8">
      <!-- Hero Banner -->
      <div
        class="bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 rounded-2xl p-6 lg:p-8 text-white shadow-lg"
      >
        <div class="max-w-3xl">
          <UBadge color="neutral" variant="subtle" size="sm" class="mb-4">
            NuxtFlare Edge Platform
          </UBadge>
          <h1 class="text-2xl lg:text-4xl font-extrabold tracking-tight">
            Headless Composables & Edge APIs
          </h1>
          <p class="mt-3 text-blue-100 text-sm lg:text-base leading-relaxed">
            Interact with Cloudflare-native edge primitives, full-stack composables, and reactive
            store state in a live Nuxt 5 environment. Build your UI freely with Nuxt UI, Tailwind,
            or any design system.
          </p>
        </div>
      </div>

      <!-- Live Status Cards -->
      <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
        <UCard>
          <span class="text-xs font-medium text-gray-500 uppercase tracking-wide">D1 Database</span>
          <div
            class="mt-1 flex items-center gap-2 font-bold text-lg text-emerald-600 dark:text-emerald-400"
          >
            <span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
            {{ stats.dbStatus }}
          </div>
        </UCard>

        <UCard>
          <span class="text-xs font-medium text-gray-500 uppercase tracking-wide"
            >KV Page Visits</span
          >
          <div class="mt-1 font-bold text-lg text-blue-600 dark:text-blue-400">
            {{ stats.kvVisits }}
          </div>
        </UCard>

        <UCard>
          <span class="text-xs font-medium text-gray-500 uppercase tracking-wide">Dev Console</span>
          <div class="mt-1 font-bold text-lg text-purple-600 dark:text-purple-400">Shift+Alt+C</div>
        </UCard>

        <UCard>
          <span class="text-xs font-medium text-gray-500 uppercase tracking-wide">Realtime DO</span>
          <div
            class="mt-1 flex items-center gap-2 font-bold text-lg text-emerald-600 dark:text-emerald-400"
          >
            <span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
            Ready
          </div>
        </UCard>
      </div>

      <!-- Section Grids -->
      <div v-for="section in quickLinks" :key="section.category" class="space-y-4">
        <div>
          <h2 class="text-lg font-bold text-gray-900 dark:text-white">{{ section.category }}</h2>
          <p class="text-xs text-gray-500 dark:text-gray-400">{{ section.desc }}</p>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <NuxtLink v-for="item in section.items" :key="item.name" :to="item.to" class="group">
            <UCard
              class="h-full transition-all duration-200 hover:shadow-md hover:border-blue-500/50 dark:hover:border-blue-400/50"
            >
              <div class="flex items-start justify-between">
                <span
                  class="font-bold text-sm text-gray-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors"
                >
                  {{ item.name }}
                </span>
                <UIcon
                  name="i-lucide-arrow-up-right"
                  class="w-4 h-4 text-gray-400 group-hover:text-blue-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
                />
              </div>
              <p class="mt-2 text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                {{ item.desc }}
              </p>
            </UCard>
          </NuxtLink>
        </div>
      </div>
    </div>
  </PlaygroundPanel>
</template>
