<script setup lang="ts">
import { computed, ref } from "vue"

import { definePageMeta, useAsyncData, useRequestURL } from "#imports"

import ConsoleShell from "../../components/ConsoleShell.vue"

definePageMeta({
  layout: false,
})

interface EnvEntry {
  key: string
  value: string
  source: ".env" | ".dev.vars"
  isSecret: boolean
}

interface BindingSummary {
  type: string
  binding: string
  detail: string
  active: boolean
}

interface SecretsStoreEntry {
  binding: string
  storeId: string
  secretName: string
  active: boolean
}

interface SecretsResponse {
  envEntries: EnvEntry[]
  hasDotEnv: boolean
  hasDevVars: boolean
  wranglerVars: Array<{ key: string; value: string }>
  secretsStore: SecretsStoreEntry[]
  bindings: BindingSummary[]
  proxyError: string | null
}

const requestOrigin = import.meta.server ? useRequestURL().origin : ""

const { data: initialData, refresh } = await useAsyncData<SecretsResponse>(
  "flare-console-secrets",
  () => $fetch(`${requestOrigin}/__flare/api/console/secrets`),
)

const loading = ref(false)
const error = ref<string | null>(null)
const envEntries = computed(() => initialData.value?.envEntries || [])
const wranglerVars = computed(() => initialData.value?.wranglerVars || [])
const secretsStore = computed(() => initialData.value?.secretsStore || [])
const bindings = computed(() => initialData.value?.bindings || [])
const proxyError = computed(() => initialData.value?.proxyError || null)

const search = ref("")
const revealedKeys = ref<Record<string, boolean>>({})

const formFile = ref<".env" | ".dev.vars">(".env")
const formKey = ref("")
const formValue = ref("")
const saving = ref(false)

const filteredEnvEntries = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return envEntries.value
  return envEntries.value.filter(
    (item) => item.key.toLowerCase().includes(q) || item.source.toLowerCase().includes(q),
  )
})

function entryId(entry: EnvEntry): string {
  return `${entry.source}:${entry.key}`
}

function toggleReveal(entry: EnvEntry) {
  const id = entryId(entry)
  revealedKeys.value[id] = !revealedKeys.value[id]
}

function maskValue(val: string): string {
  if (!val) return "(empty)"
  return "•".repeat(Math.min(Math.max(val.length, 8), 24))
}

function editEntry(entry: EnvEntry) {
  formFile.value = entry.source
  formKey.value = entry.key
  formValue.value = entry.value
}

async function reloadData() {
  loading.value = true
  error.value = null
  try {
    await refresh()
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : "Failed to refresh secrets"
  } finally {
    loading.value = false
  }
}

async function saveEntry() {
  if (!formKey.value.trim()) return
  saving.value = true
  error.value = null
  try {
    const res = await $fetch<{ ok: boolean; error?: string }>("/__flare/api/console/secrets", {
      method: "POST",
      body: {
        action: "set",
        file: formFile.value,
        key: formKey.value.trim(),
        value: formValue.value,
      },
    })
    if (!res.ok) {
      error.value = res.error || "Failed to save variable"
      return
    }
    formKey.value = ""
    formValue.value = ""
    await reloadData()
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : "Failed to save variable"
  } finally {
    saving.value = false
  }
}

async function deleteEntry(entry: EnvEntry) {
  loading.value = true
  error.value = null
  try {
    const res = await $fetch<{ ok: boolean; error?: string }>("/__flare/api/console/secrets", {
      method: "POST",
      body: {
        action: "delete",
        file: entry.source,
        key: entry.key,
      },
    })
    if (!res.ok) {
      error.value = res.error || "Failed to delete variable"
      return
    }
    await reloadData()
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : "Failed to delete variable"
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <ConsoleShell title="Secrets & Bindings">
    <template #actions>
      <UButton
        size="xs"
        variant="outline"
        color="neutral"
        icon="i-lucide-refresh-cw"
        :loading="loading"
        label="Refresh"
        @click="reloadData"
      />
    </template>

    <div class="space-y-6">
      <UAlert v-if="error" color="error" variant="subtle" :title="error" />
      <UAlert v-if="proxyError" color="warning" variant="subtle" :title="proxyError" />

      <!-- Add / Update .env or .dev.vars Entry -->
      <UCard>
        <template #header>
          <h2 class="font-semibold text-sm">Set Local Environment Variable / Secret</h2>
        </template>
        <form class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end" @submit.prevent="saveEntry">
          <div class="md:col-span-2">
            <label class="block text-xs text-muted mb-1">File</label>
            <USelect v-model="formFile" size="sm" :items="['.env', '.dev.vars']" class="w-full" />
          </div>
          <div class="md:col-span-4">
            <label class="block text-xs text-muted mb-1">Key</label>
            <UInput
              v-model="formKey"
              size="sm"
              placeholder="STRIPE_SECRET_KEY"
              class="font-mono w-full"
            />
          </div>
          <div class="md:col-span-4">
            <label class="block text-xs text-muted mb-1">Value</label>
            <UInput
              v-model="formValue"
              size="sm"
              placeholder="sk_test_..."
              class="font-mono w-full"
            />
          </div>
          <div class="md:col-span-2">
            <UButton
              type="submit"
              size="sm"
              color="primary"
              block
              icon="i-lucide-save"
              :loading="saving"
              label="Save"
            />
          </div>
        </form>
      </UCard>

      <!-- .env and .dev.vars Table -->
      <UCard>
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 class="font-semibold text-sm">
              .env &amp; .dev.vars ({{ filteredEnvEntries.length }})
            </h2>
            <UInput
              v-model="search"
              size="xs"
              icon="i-lucide-search"
              placeholder="Filter keys..."
              class="w-56"
            />
          </div>
        </template>

        <div v-if="filteredEnvEntries.length === 0" class="py-6 text-center text-sm text-muted">
          No variables found in <code>.env</code> or <code>.dev.vars</code>.
        </div>
        <div v-else class="overflow-x-auto">
          <table class="w-full text-xs font-mono border-collapse">
            <thead>
              <tr class="border-b border-default text-left text-muted">
                <th class="py-2 pr-4 font-semibold">Key</th>
                <th class="py-2 pr-4 font-semibold">Source</th>
                <th class="py-2 pr-4 font-semibold">Value</th>
                <th class="py-2 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-default">
              <tr v-for="entry in filteredEnvEntries" :key="entryId(entry)">
                <td class="py-2 pr-4 font-semibold">
                  <span>{{ entry.key }}</span>
                  <UBadge
                    v-if="entry.isSecret"
                    color="warning"
                    variant="subtle"
                    size="xs"
                    class="ml-2"
                    label="secret"
                  />
                </td>
                <td class="py-2 pr-4">
                  <UBadge color="neutral" variant="subtle" size="xs" :label="entry.source" />
                </td>
                <td class="py-2 pr-4 max-w-md truncate">
                  <span v-if="!entry.isSecret || revealedKeys[entryId(entry)]">
                    {{ entry.value || "(empty)" }}
                  </span>
                  <span v-else class="text-muted">{{ maskValue(entry.value) }}</span>
                </td>
                <td class="py-2 text-right whitespace-nowrap space-x-1">
                  <UButton
                    v-if="entry.isSecret"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    :icon="revealedKeys[entryId(entry)] ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                    @click="toggleReveal(entry)"
                  />
                  <UButton
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    icon="i-lucide-pencil"
                    @click="editEntry(entry)"
                  />
                  <UButton
                    size="xs"
                    variant="ghost"
                    color="error"
                    icon="i-lucide-trash-2"
                    @click="deleteEntry(entry)"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </UCard>

      <!-- Secrets Store & Wrangler Vars -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <UCard>
          <template #header>
            <h2 class="font-semibold text-sm">Secrets Store ({{ secretsStore.length }})</h2>
          </template>
          <div v-if="secretsStore.length === 0" class="text-xs text-muted">
            No <code>secrets_store_secrets</code> bindings configured.
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="item in secretsStore"
              :key="item.binding"
              class="flex items-center justify-between text-xs font-mono border border-default rounded-md px-3 py-2"
            >
              <div>
                <div class="font-semibold">{{ item.binding }}</div>
                <div class="text-muted">{{ item.storeId }} / {{ item.secretName }}</div>
              </div>
              <UBadge
                :color="item.active ? 'success' : 'warning'"
                variant="subtle"
                size="xs"
                :label="item.active ? 'active' : 'inactive'"
              />
            </div>
          </div>
        </UCard>

        <UCard>
          <template #header>
            <h2 class="font-semibold text-sm">Wrangler Vars ({{ wranglerVars.length }})</h2>
          </template>
          <div v-if="wranglerVars.length === 0" class="text-xs text-muted">
            No plain <code>vars</code> configured in Wrangler config.
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="v in wranglerVars"
              :key="v.key"
              class="flex items-center justify-between gap-4 text-xs font-mono border border-default rounded-md px-3 py-2"
            >
              <span class="font-semibold">{{ v.key }}</span>
              <span class="text-muted truncate">{{ v.value }}</span>
            </div>
          </div>
        </UCard>
      </div>

      <!-- Cloudflare Bindings Inspector -->
      <UCard>
        <template #header>
          <h2 class="font-semibold text-sm">Cloudflare Bindings ({{ bindings.length }})</h2>
        </template>
        <div v-if="bindings.length === 0" class="text-xs text-muted">
          No Cloudflare bindings detected.
        </div>
        <div v-else class="overflow-x-auto">
          <table class="w-full text-xs font-mono border-collapse">
            <thead>
              <tr class="border-b border-default text-left text-muted">
                <th class="py-2 pr-4 font-semibold">Binding</th>
                <th class="py-2 pr-4 font-semibold">Type</th>
                <th class="py-2 pr-4 font-semibold">Target / Detail</th>
                <th class="py-2 text-right font-semibold">Dev Proxy</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-default">
              <tr v-for="b in bindings" :key="`${b.type}:${b.binding}`">
                <td class="py-2 pr-4 font-semibold">{{ b.binding }}</td>
                <td class="py-2 pr-4">
                  <UBadge color="neutral" variant="subtle" size="xs" :label="b.type" />
                </td>
                <td class="py-2 pr-4 text-muted">{{ b.detail || "—" }}</td>
                <td class="py-2 text-right">
                  <UBadge
                    :color="b.active ? 'success' : 'warning'"
                    variant="subtle"
                    size="xs"
                    :label="b.active ? 'active' : 'inactive'"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </UCard>
    </div>
  </ConsoleShell>
</template>
