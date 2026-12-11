<script setup lang="ts">
import { ref, onMounted } from "vue"

const records = ref<any[]>([])
const loading = ref(false)
const lastResponse = ref<any>(null)

const columns = [
  { accessorKey: "id", header: "ID" },
  { accessorKey: "name", header: "Name" },
  { accessorKey: "created_at", header: "Created At" },
]

async function runQuery() {
  loading.value = true
  try {
    const res = await $fetch<any>("/api/db")
    lastResponse.value = res
    records.value = res.users || []
  } catch (err: any) {
    lastResponse.value = { error: err.message }
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  runQuery()
})
</script>

<template>
  <PlaygroundPanel
    title="Database (D1 & Drizzle)"
    description="D1 database queries and live records inspector."
    icon="i-lucide-table"
  >
    <div class="space-y-6">
      <div class="flex items-center justify-between">
        <div>
          <h2 class="text-xl font-bold">Cloudflare D1 & Drizzle ORM (useD1 / useDrizzle)</h2>
          <p class="text-xs text-gray-500">
            Query and mutate Cloudflare D1 SQLite database with auto-imported drizzle utilities at
            the edge.
          </p>
        </div>

        <UButton
          label="Run Insert & Select Query"
          color="primary"
          icon="i-lucide-play"
          :loading="loading"
          @click="runQuery"
        />
      </div>

      <!-- Results Table -->
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="font-bold text-sm">Recent Records in D1</h3>
            <UBadge color="neutral" variant="subtle" size="sm" class="font-mono">
              {{ records.length }} rows returned
            </UBadge>
          </div>
        </template>

        <UTable
          :data="records"
          :columns="columns"
          :loading="loading"
          empty="No records yet. Click 'Run Insert & Select Query' to insert."
        />
      </UCard>

      <!-- Raw JSON Inspector -->
      <UCard>
        <template #header>
          <h3 class="font-bold text-sm">Raw D1 API Payload</h3>
        </template>
        <pre
          class="p-3 bg-gray-100 dark:bg-gray-950 rounded-lg text-xs font-mono overflow-x-auto"
          >{{ JSON.stringify(lastResponse, null, 2) }}</pre>
      </UCard>
    </div>
  </PlaygroundPanel>
</template>
