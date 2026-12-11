<script setup lang="ts">
import { ref, onMounted } from "vue"

const testKey = ref("demo:session:101")
const testValue = ref(JSON.stringify({ user: "Alex", role: "admin", active: true }, null, 2))
const testTtl = ref<number | undefined>(undefined)
const responseLog = ref<any>(null)
const storedKeys = ref<string[]>([])
const loading = ref(false)

async function fetchAllKeys() {
  loading.value = true
  try {
    const res = await $fetch<{
      success: boolean
      keys: string[]
      count: number
    }>("/api/kv?keys=true")
    storedKeys.value = res.keys || []
  } catch (err: any) {
    responseLog.value = { error: err.message }
  } finally {
    loading.value = false
  }
}

async function saveKey() {
  loading.value = true
  try {
    let parsedValue: any = testValue.value
    try {
      parsedValue = JSON.parse(testValue.value)
    } catch {}

    const res = await $fetch("/api/kv", {
      method: "POST",
      body: {
        key: testKey.value,
        value: parsedValue,
        ttl: testTtl.value,
      },
    })
    responseLog.value = res
    await fetchAllKeys()
  } catch (err: any) {
    responseLog.value = { error: err.message }
  } finally {
    loading.value = false
  }
}

async function getKey(k?: string) {
  loading.value = true
  const keyToFetch = k || testKey.value
  try {
    const res = await $fetch(`/api/kv?key=${encodeURIComponent(keyToFetch)}`)
    responseLog.value = res
  } catch (err: any) {
    responseLog.value = { error: err.message }
  } finally {
    loading.value = false
  }
}

async function deleteKey(k?: string) {
  loading.value = true
  const keyToDelete = k || testKey.value
  try {
    const res = await $fetch(`/api/kv?key=${encodeURIComponent(keyToDelete)}`, {
      method: "DELETE",
    })
    responseLog.value = res
    await fetchAllKeys()
  } catch (err: any) {
    responseLog.value = { error: err.message }
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  fetchAllKeys()
})
</script>

<template>
  <PlaygroundPanel
    title="KV Storage (useKV)"
    description="Edge Key-Value CRUD tester with TTL and namespace support."
    icon="i-lucide-database"
  >
    <div class="space-y-6">
      <div>
        <h2 class="text-xl font-bold">KV Storage Playground (useKV)</h2>
        <p class="text-xs text-gray-500">
          Test Cloudflare Workers KV read, write, delete, TTL expiration, and list keys at the edge.
        </p>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <!-- Form Panel -->
        <UCard>
          <template #header>
            <h3 class="font-bold text-sm">Key-Value Operations</h3>
          </template>

          <div class="space-y-4">
            <UFormField label="Key Name">
              <UInput v-model="testKey" type="text" class="font-mono w-full" />
            </UFormField>

            <UFormField label="Value (JSON or String)">
              <UTextarea v-model="testValue" :rows="5" class="font-mono text-xs w-full" />
            </UFormField>

            <UFormField label="TTL in Seconds" description="Optional expiration window in seconds">
              <UInputNumber v-model="testTtl" placeholder="e.g. 3600" class="w-full" />
            </UFormField>

            <div class="flex flex-wrap gap-2 pt-2">
              <UButton label="kv.set()" color="primary" :loading="loading" @click="saveKey" />
              <UButton
                label="kv.get()"
                color="neutral"
                variant="outline"
                :disabled="loading"
                @click="getKey()"
              />
              <UButton
                label="kv.delete()"
                color="error"
                variant="outline"
                :disabled="loading"
                @click="deleteKey()"
              />
            </div>
          </div>
        </UCard>

        <!-- Right Column: Stored Keys & Response Inspector -->
        <div class="space-y-6">
          <!-- Keys List -->
          <UCard>
            <template #header>
              <div class="flex items-center justify-between">
                <h3 class="font-bold text-sm">Stored KV Keys ({{ storedKeys.length }})</h3>
                <UButton
                  label="Refresh Keys"
                  variant="ghost"
                  color="primary"
                  size="xs"
                  icon="i-lucide-refresh-cw"
                  @click="fetchAllKeys"
                />
              </div>
            </template>

            <div class="max-h-48 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-800">
              <div
                v-for="k in storedKeys"
                :key="k"
                class="py-2 flex items-center justify-between text-xs font-mono"
              >
                <UButton
                  :label="k"
                  variant="link"
                  color="neutral"
                  size="xs"
                  class="p-0 font-mono"
                  @click="getKey(k)"
                />
                <UButton
                  icon="i-lucide-trash"
                  variant="ghost"
                  color="error"
                  size="xs"
                  aria-label="Delete key"
                  @click="deleteKey(k)"
                />
              </div>
              <div v-if="storedKeys.length === 0" class="py-4 text-center text-xs text-gray-400">
                No keys found in this namespace.
              </div>
            </div>
          </UCard>

          <!-- Response Inspector -->
          <UCard>
            <template #header>
              <h3 class="font-bold text-sm">Response Inspector</h3>
            </template>
            <pre
              class="p-3 bg-gray-100 dark:bg-gray-950 rounded-lg text-xs font-mono overflow-x-auto max-h-48"
              >{{
                responseLog ? JSON.stringify(responseLog, null, 2) : "No operation run yet."
              }}</pre>
          </UCard>
        </div>
      </div>
    </div>
  </PlaygroundPanel>
</template>
