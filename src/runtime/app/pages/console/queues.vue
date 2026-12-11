<script setup lang="ts">
import { computed, ref } from "vue"

import { definePageMeta, useAsyncData, useRequestURL } from "#imports"

import ConsoleShell from "../../components/ConsoleShell.vue"

definePageMeta({
  layout: false,
})

interface QueueItem {
  name: string
  binding: string
  queueName: string
  isPrimary: boolean
  maxBatchSize: number | null
  maxBatchTimeout: number | null
  maxRetries: number | null
  deadLetterQueue: string | null
  maxConcurrency: number | null
  retryDelay: number | null
  deliveryDelay: number | null
  filePath: string | null
  active: boolean
}

interface ConsumerItem {
  name: string
  filePath: string
}

interface JobItem {
  name: string
  filePath: string
}

interface CronItem {
  cron: string
  name: string
  description: string | null
  filePath: string
}

interface QueuesResponse {
  queues: QueueItem[]
  consumers: ConsumerItem[]
  jobs: JobItem[]
  crons: CronItem[]
  proxyError: string | null
}

const requestOrigin = import.meta.server ? useRequestURL().origin : ""

const {
  data: initialData,
  pending,
  refresh,
} = await useAsyncData<QueuesResponse>("flare-console-queues", () =>
  $fetch(`${requestOrigin}/__flare/api/console/queues`),
)

const activeTab = ref<"queues" | "workers" | "cron">("queues")
const error = ref<string | null>(null)
const sendSuccess = ref<string | null>(null)
const sending = ref(false)

const queues = computed(() => initialData.value?.queues || [])
const consumers = computed(() => initialData.value?.consumers || [])
const jobs = computed(() => initialData.value?.jobs || [])
const crons = computed(() => initialData.value?.crons || [])
const proxyError = computed(() => initialData.value?.proxyError || null)

const selectedBinding = ref<string>(initialData.value?.queues?.[0]?.binding || "QUEUE")
const payloadInput = ref('{\n  "type": "test",\n  "message": "Hello from NuxtFlare Console"\n}')
const delaySeconds = ref(0)

const toolbarLinks = computed(() => [
  [
    {
      label: "Queues",
      icon: "i-lucide-layers",
      badge: queues.value.length,
      active: activeTab.value === "queues",
      onSelect: () => {
        activeTab.value = "queues"
      },
    },
    {
      label: "Consumers & Jobs",
      icon: "i-lucide-cpu",
      badge: consumers.value.length + jobs.value.length,
      active: activeTab.value === "workers",
      onSelect: () => {
        activeTab.value = "workers"
      },
    },
    {
      label: "Cron Tasks",
      icon: "i-lucide-clock",
      badge: crons.value.length,
      active: activeTab.value === "cron",
      onSelect: () => {
        activeTab.value = "cron"
      },
    },
  ],
])

async function sendTestMessage() {
  error.value = null
  sendSuccess.value = null
  sending.value = true
  try {
    const res = await $fetch<{ ok: boolean; binding?: string; error?: string }>(
      "/__flare/api/console/queues",
      {
        method: "POST",
        body: {
          action: "send",
          binding: selectedBinding.value,
          payload: payloadInput.value,
          delaySeconds: Number(delaySeconds.value || 0),
        },
      },
    )
    if (!res.ok) {
      error.value = res.error || "Failed to enqueue test message"
      return
    }
    sendSuccess.value = `Enqueued message to "${res.binding || selectedBinding.value}".`
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : "Failed to enqueue test message"
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <ConsoleShell title="Queues">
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
      <UAlert v-if="error" color="error" variant="subtle" :title="error" />
      <UAlert v-if="sendSuccess" color="success" variant="subtle" :title="sendSuccess" />
      <UAlert v-if="proxyError" color="warning" variant="subtle" :title="proxyError" />

      <template v-if="activeTab === 'queues'">
        <!-- Queue Bindings -->
        <UCard>
          <template #header>
            <h2 class="font-semibold text-sm">Queue Bindings ({{ queues.length }})</h2>
          </template>
          <div v-if="queues.length === 0" class="py-6 text-center text-xs text-muted">
            No queue bindings configured. Enable <code>queue: true</code> or add files in
            <code>flare/queues/</code>.
          </div>
          <div v-else class="overflow-x-auto">
            <table class="w-full text-xs font-mono border-collapse">
              <thead>
                <tr class="border-b border-default text-left text-muted">
                  <th class="py-2 pr-4 font-semibold">Binding</th>
                  <th class="py-2 pr-4 font-semibold">Queue Name</th>
                  <th class="py-2 pr-4 font-semibold">DLQ</th>
                  <th class="py-2 pr-4 font-semibold">Batch / Retries</th>
                  <th class="py-2 pr-4 font-semibold">Source</th>
                  <th class="py-2 text-right font-semibold">Dev Proxy</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr v-for="q in queues" :key="q.binding">
                  <td class="py-2 pr-4 font-semibold">
                    {{ q.binding }}
                    <span v-if="q.isPrimary" class="text-primary ml-1">(primary)</span>
                  </td>
                  <td class="py-2 pr-4">{{ q.queueName }}</td>
                  <td class="py-2 pr-4 text-muted">{{ q.deadLetterQueue || "—" }}</td>
                  <td class="py-2 pr-4 text-muted">
                    batch {{ q.maxBatchSize ?? "default" }} · retries
                    {{ q.maxRetries ?? "default" }}
                  </td>
                  <td class="py-2 pr-4 text-muted">{{ q.filePath || "nuxt.config" }}</td>
                  <td class="py-2 text-right">
                    <UBadge
                      :color="q.active ? 'success' : 'warning'"
                      variant="subtle"
                      size="xs"
                      :label="q.active ? 'active' : 'inactive'"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </UCard>

        <!-- Send Test Message -->
        <UCard v-if="queues.length > 0">
          <template #header>
            <div class="flex items-center justify-between">
              <h2 class="font-semibold text-sm">Enqueue Test Message</h2>
              <UButton
                size="xs"
                color="primary"
                icon="i-lucide-send"
                :loading="sending"
                label="Send Message"
                @click="sendTestMessage"
              />
            </div>
          </template>
          <div class="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div class="md:col-span-4 space-y-3">
              <div>
                <label class="block text-xs text-muted mb-1">Target Binding</label>
                <USelect
                  v-model="selectedBinding"
                  size="sm"
                  :items="queues.map((q) => q.binding)"
                  class="font-mono w-full"
                />
              </div>
              <div>
                <label class="block text-xs text-muted mb-1">Delay (seconds)</label>
                <UInput
                  v-model.number="delaySeconds"
                  type="number"
                  size="sm"
                  min="0"
                  class="w-full"
                />
              </div>
            </div>
            <div class="md:col-span-8">
              <label class="block text-xs text-muted mb-1">JSON / Text Payload</label>
              <UTextarea v-model="payloadInput" :rows="4" class="font-mono text-xs w-full" />
            </div>
          </div>
        </UCard>
      </template>

      <template v-else-if="activeTab === 'workers'">
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <UCard>
            <template #header>
              <h2 class="font-semibold text-sm">Queue Consumers ({{ consumers.length }})</h2>
            </template>
            <div v-if="consumers.length === 0" class="text-xs text-muted">
              No queue consumer files found under <code>server/queues/</code>.
            </div>
            <div v-else class="space-y-2">
              <div
                v-for="c in consumers"
                :key="c.filePath"
                class="flex items-center justify-between text-xs font-mono border border-default rounded-md px-3 py-2"
              >
                <span class="font-semibold">{{ c.name }}</span>
                <span class="text-muted truncate">{{ c.filePath }}</span>
              </div>
            </div>
          </UCard>

          <UCard>
            <template #header>
              <h2 class="font-semibold text-sm">Background Jobs ({{ jobs.length }})</h2>
            </template>
            <div v-if="jobs.length === 0" class="text-xs text-muted">
              No background job files found under <code>server/jobs/</code>.
            </div>
            <div v-else class="space-y-2">
              <div
                v-for="j in jobs"
                :key="j.filePath"
                class="flex items-center justify-between text-xs font-mono border border-default rounded-md px-3 py-2"
              >
                <span class="font-semibold">{{ j.name }}</span>
                <span class="text-muted truncate">{{ j.filePath }}</span>
              </div>
            </div>
          </UCard>
        </div>
      </template>

      <template v-else-if="activeTab === 'cron'">
        <UCard>
          <template #header>
            <h2 class="font-semibold text-sm">Scheduled Cron Tasks ({{ crons.length }})</h2>
          </template>
          <div v-if="crons.length === 0" class="py-6 text-center text-xs text-muted">
            No scheduled tasks found under <code>server/tasks/</code> or <code>server/cron/</code>.
          </div>
          <div v-else class="overflow-x-auto">
            <table class="w-full text-xs font-mono border-collapse">
              <thead>
                <tr class="border-b border-default text-left text-muted">
                  <th class="py-2 pr-4 font-semibold">Task</th>
                  <th class="py-2 pr-4 font-semibold">Cron</th>
                  <th class="py-2 pr-4 font-semibold">Description</th>
                  <th class="py-2 font-semibold">File</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr v-for="t in crons" :key="t.filePath">
                  <td class="py-2 pr-4 font-semibold">{{ t.name }}</td>
                  <td class="py-2 pr-4">
                    <UBadge color="primary" variant="subtle" size="xs" :label="t.cron" />
                  </td>
                  <td class="py-2 pr-4 text-muted">{{ t.description || "—" }}</td>
                  <td class="py-2 text-muted">{{ t.filePath }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </UCard>
      </template>
    </div>
  </ConsoleShell>
</template>
