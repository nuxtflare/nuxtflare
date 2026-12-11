<script setup lang="ts">
import { ref } from "vue"

import { definePageMeta, useAsyncData, useRequestURL } from "#imports"

import ConsoleShell from "../../components/ConsoleShell.vue"

definePageMeta({
  layout: false,
})

interface DiscoveredKV {
  name: string
  isPrimary: boolean
  binding: string
  id: string
}

interface KvKeyItem {
  name: string
  expiration?: number
  metadata?: unknown
}

interface KvListResponse {
  namespaces: DiscoveredKV[]
  binding: string | null
  keys?: KvKeyItem[]
  list_complete?: boolean
  cursor?: string
  error?: string
}

const requestOrigin = import.meta.server ? useRequestURL().origin : ""

const { data: initialKv } = await useAsyncData<KvListResponse>("flare-console-kv", () =>
  $fetch(`${requestOrigin}/__flare/api/console/kv`),
)

const kvLoading = ref(false)
const kvError = ref<string | null>(initialKv.value?.error ?? null)
const kvNamespaces = ref<DiscoveredKV[]>(initialKv.value?.namespaces || [])
const selectedBinding = ref<string>(initialKv.value?.binding || "")
const kvPrefix = ref("")
const kvKeys = ref<KvKeyItem[]>(initialKv.value?.keys || [])
const kvListComplete = ref(initialKv.value?.list_complete ?? true)
const kvCursor = ref<string | undefined>(initialKv.value?.cursor)

const isKvModalOpen = ref(false)
const kvModalMode = ref<"create" | "edit">("create")
const kvSaving = ref(false)
const kvForm = ref({
  key: "",
  value: "",
  ttl: "",
  metadata: "",
})

async function loadKvKeys(append = false) {
  kvLoading.value = true
  kvError.value = null
  try {
    const params = new URLSearchParams()
    if (selectedBinding.value) params.set("binding", selectedBinding.value)
    if (kvPrefix.value.trim()) params.set("prefix", kvPrefix.value.trim())
    if (append && kvCursor.value) params.set("cursor", kvCursor.value)

    const res = await $fetch<KvListResponse>(`/__flare/api/console/kv?${params.toString()}`)
    kvNamespaces.value = res.namespaces || []
    if (!selectedBinding.value && res.binding) {
      selectedBinding.value = res.binding
    }
    if (res.error) kvError.value = res.error
    kvKeys.value = append ? [...kvKeys.value, ...(res.keys || [])] : res.keys || []
    kvListComplete.value = res.list_complete ?? true
    kvCursor.value = res.cursor
  } catch (err: unknown) {
    kvError.value = err instanceof Error ? err.message : "Failed to load KV keys"
  } finally {
    kvLoading.value = false
  }
}

function openCreateKv() {
  kvModalMode.value = "create"
  kvForm.value = { key: "", value: "", ttl: "", metadata: "" }
  isKvModalOpen.value = true
}

async function openEditKv(keyName: string) {
  kvModalMode.value = "edit"
  kvForm.value = { key: keyName, value: "Loading...", ttl: "", metadata: "" }
  isKvModalOpen.value = true
  try {
    const params = new URLSearchParams({ key: keyName })
    if (selectedBinding.value) params.set("binding", selectedBinding.value)
    const res = await $fetch<{ value?: unknown; metadata?: unknown }>(
      `/__flare/api/console/kv?${params.toString()}`,
    )
    let formatted =
      typeof res.value === "string" ? res.value : JSON.stringify(res.value ?? "", null, 2)
    if (typeof res.value === "string") {
      try {
        const parsed = JSON.parse(res.value)
        formatted = JSON.stringify(parsed, null, 2)
      } catch {}
    }
    kvForm.value = {
      key: keyName,
      value: formatted,
      ttl: "",
      metadata: res.metadata ? JSON.stringify(res.metadata, null, 2) : "",
    }
  } catch (err: unknown) {
    kvError.value = err instanceof Error ? err.message : "Failed to read key"
  }
}

async function saveKvKey() {
  if (!kvForm.value.key.trim()) return
  kvSaving.value = true
  kvError.value = null
  try {
    let parsedMetadata: unknown
    if (kvForm.value.metadata.trim()) {
      parsedMetadata = JSON.parse(kvForm.value.metadata)
    }
    await $fetch("/__flare/api/console/kv", {
      method: "POST",
      body: {
        binding: selectedBinding.value,
        key: kvForm.value.key.trim(),
        value: kvForm.value.value,
        ttl: kvForm.value.ttl ? Number(kvForm.value.ttl) : undefined,
        metadata: parsedMetadata,
      },
    })
    isKvModalOpen.value = false
    await loadKvKeys()
  } catch (err: unknown) {
    kvError.value = err instanceof Error ? err.message : "Failed to save key"
  } finally {
    kvSaving.value = false
  }
}

async function deleteKvKey(keyName: string) {
  kvError.value = null
  try {
    const params = new URLSearchParams({ key: keyName })
    if (selectedBinding.value) params.set("binding", selectedBinding.value)
    await $fetch(`/__flare/api/console/kv?${params.toString()}`, { method: "DELETE" })
    if (isKvModalOpen.value && kvForm.value.key === keyName) {
      isKvModalOpen.value = false
    }
    await loadKvKeys()
  } catch (err: unknown) {
    kvError.value = err instanceof Error ? err.message : "Failed to delete key"
  }
}

function formatExpiration(exp?: number): string {
  if (!exp) return "Never"
  return `${new Date(exp * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC`
}
</script>

<template>
  <ConsoleShell title="KV Storage">
    <template #actions>
      <UButton
        size="xs"
        variant="outline"
        color="neutral"
        icon="i-lucide-refresh-cw"
        :loading="kvLoading"
        label="Refresh"
        @click="loadKvKeys()"
      />
    </template>

    <div class="space-y-6">
      <UAlert v-if="kvError" color="error" variant="subtle" :title="kvError" />

      <div v-if="kvNamespaces.length > 0" class="flex flex-wrap items-center gap-2">
        <UButton
          v-for="ns in kvNamespaces"
          :key="ns.binding"
          size="xs"
          :variant="selectedBinding === ns.binding ? 'solid' : 'outline'"
          :color="selectedBinding === ns.binding ? 'primary' : 'neutral'"
          @click="
            () => {
              selectedBinding = ns.binding
              loadKvKeys()
            }
          "
        >
          <span>{{ ns.binding }}</span>
          <span v-if="ns.isPrimary" class="opacity-75">(primary)</span>
        </UButton>
      </div>

      <UCard v-if="kvNamespaces.length === 0 && !kvLoading">
        <div class="text-sm text-muted">
          No KV namespaces configured. Enable <code>kv: true</code> in
          <code>nuxt.config.ts</code> or add files in <code>kv/</code>.
        </div>
      </UCard>

      <UCard v-else>
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-2 flex-1 min-w-60">
              <UInput
                v-model="kvPrefix"
                placeholder="Filter by key prefix..."
                icon="i-lucide-search"
                size="sm"
                class="flex-1 max-w-sm"
                @keyup.enter="loadKvKeys()"
              />
              <UButton
                size="sm"
                variant="outline"
                color="neutral"
                label="Filter"
                @click="loadKvKeys()"
              />
            </div>
            <UButton
              size="sm"
              color="primary"
              icon="i-lucide-plus"
              label="Add Key"
              @click="openCreateKv()"
            />
          </div>
        </template>

        <div v-if="kvKeys.length === 0" class="py-8 text-center text-sm text-muted">
          {{ kvLoading ? "Loading keys..." : "No keys found in this namespace." }}
        </div>

        <div v-else class="divide-y divide-default">
          <div
            v-for="item in kvKeys"
            :key="item.name"
            class="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
          >
            <div class="min-w-0">
              <button
                type="button"
                class="text-sm font-mono font-medium hover:text-primary truncate block text-left"
                @click="openEditKv(item.name)"
              >
                {{ item.name }}
              </button>
              <div class="text-xs text-muted mt-0.5 flex items-center gap-3">
                <span>Expires: {{ formatExpiration(item.expiration) }}</span>
                <span v-if="item.metadata">Has metadata</span>
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-lucide-pencil"
                @click="openEditKv(item.name)"
              />
              <UButton
                size="xs"
                variant="ghost"
                color="error"
                icon="i-lucide-trash-2"
                @click="deleteKvKey(item.name)"
              />
            </div>
          </div>
        </div>

        <template v-if="!kvListComplete" #footer>
          <div class="flex justify-center">
            <UButton
              size="xs"
              variant="outline"
              color="neutral"
              :loading="kvLoading"
              label="Load More"
              @click="loadKvKeys(true)"
            />
          </div>
        </template>
      </UCard>

      <UModal
        v-model:open="isKvModalOpen"
        :title="kvModalMode === 'create' ? 'Add KV Key' : `Edit ${kvForm.key}`"
      >
        <template #body>
          <div class="space-y-4">
            <div>
              <label class="block text-xs font-medium mb-1">Key</label>
              <UInput
                v-model="kvForm.key"
                :disabled="kvModalMode === 'edit'"
                placeholder="e.g. session:user-1"
                class="w-full font-mono"
              />
            </div>
            <div>
              <label class="block text-xs font-medium mb-1">Value (string or JSON)</label>
              <UTextarea
                v-model="kvForm.value"
                :rows="6"
                placeholder='{"hello": "world"}'
                class="w-full font-mono"
              />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-medium mb-1">TTL (seconds, min 60)</label>
                <UInput v-model="kvForm.ttl" type="number" placeholder="Optional" />
              </div>
              <div>
                <label class="block text-xs font-medium mb-1">Metadata (JSON)</label>
                <UInput v-model="kvForm.metadata" placeholder='{"source":"console"}' />
              </div>
            </div>
          </div>
        </template>
        <template #footer>
          <div class="flex items-center justify-between w-full">
            <UButton
              v-if="kvModalMode === 'edit'"
              color="error"
              variant="ghost"
              label="Delete"
              @click="deleteKvKey(kvForm.key)"
            />
            <span v-else />
            <div class="flex items-center gap-2">
              <UButton
                color="neutral"
                variant="ghost"
                label="Cancel"
                @click="isKvModalOpen = false"
              />
              <UButton color="primary" :loading="kvSaving" label="Save" @click="saveKvKey()" />
            </div>
          </div>
        </template>
      </UModal>
    </div>
  </ConsoleShell>
</template>
