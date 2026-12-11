<script setup lang="ts">
import { ref } from "vue"

import { definePageMeta, useAsyncData, useRequestURL } from "#imports"

import ConsoleShell from "../../components/ConsoleShell.vue"

definePageMeta({
  layout: false,
})

interface DiscoveredBlob {
  name: string
  isPrimary: boolean
  binding: string
  bucketName: string
}

interface BlobObjectItem {
  key: string
  size: number
  etag?: string
  uploaded?: string
  contentType?: string
}

interface BlobListResponse {
  buckets: DiscoveredBlob[]
  binding: string | null
  objects?: BlobObjectItem[]
  truncated?: boolean
  cursor?: string
  error?: string
}

const requestOrigin = import.meta.server ? useRequestURL().origin : ""

const { data: initialBlob } = await useAsyncData<BlobListResponse>("flare-console-blob", () =>
  $fetch(`${requestOrigin}/__flare/api/console/blob`),
)

const blobLoading = ref(false)
const blobError = ref<string | null>(initialBlob.value?.error ?? null)
const buckets = ref<DiscoveredBlob[]>(initialBlob.value?.buckets || [])
const selectedBinding = ref<string>(initialBlob.value?.binding || "")
const blobPrefix = ref("")
const objects = ref<BlobObjectItem[]>(initialBlob.value?.objects || [])
const truncated = ref(initialBlob.value?.truncated ?? false)
const cursor = ref<string | undefined>(initialBlob.value?.cursor)

const isUploadModalOpen = ref(false)
const uploadPrefix = ref("")
const uploadFile = ref<File | null>(null)
const uploading = ref(false)

const previewItem = ref<BlobObjectItem | null>(null)
const isPreviewOpen = ref(false)

async function loadObjects(append = false) {
  blobLoading.value = true
  blobError.value = null
  try {
    const params = new URLSearchParams()
    if (selectedBinding.value) params.set("binding", selectedBinding.value)
    if (blobPrefix.value.trim()) params.set("prefix", blobPrefix.value.trim())
    if (append && cursor.value) params.set("cursor", cursor.value)

    const res = await $fetch<BlobListResponse>(`/__flare/api/console/blob?${params.toString()}`)
    buckets.value = res.buckets || []
    if (!selectedBinding.value && res.binding) {
      selectedBinding.value = res.binding
    }
    if (res.error) blobError.value = res.error
    objects.value = append ? [...objects.value, ...(res.objects || [])] : res.objects || []
    truncated.value = res.truncated ?? false
    cursor.value = res.cursor
  } catch (err: unknown) {
    blobError.value = err instanceof Error ? err.message : "Failed to load R2 objects"
  } finally {
    blobLoading.value = false
  }
}

function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  uploadFile.value = input.files?.[0] || null
}

async function submitUpload() {
  if (!uploadFile.value) return
  uploading.value = true
  blobError.value = null
  try {
    const fd = new FormData()
    if (selectedBinding.value) fd.append("binding", selectedBinding.value)
    if (uploadPrefix.value.trim()) fd.append("prefix", uploadPrefix.value.trim())
    fd.append("file", uploadFile.value)

    await $fetch("/__flare/api/console/blob", {
      method: "POST",
      body: fd,
    })
    isUploadModalOpen.value = false
    uploadFile.value = null
    uploadPrefix.value = ""
    await loadObjects()
  } catch (err: unknown) {
    blobError.value = err instanceof Error ? err.message : "Upload failed"
  } finally {
    uploading.value = false
  }
}

async function deleteObject(key: string) {
  blobError.value = null
  try {
    const params = new URLSearchParams({ key })
    if (selectedBinding.value) params.set("binding", selectedBinding.value)
    await $fetch(`/__flare/api/console/blob?${params.toString()}`, { method: "DELETE" })
    if (isPreviewOpen.value && previewItem.value?.key === key) {
      isPreviewOpen.value = false
    }
    await loadObjects()
  } catch (err: unknown) {
    blobError.value = err instanceof Error ? err.message : "Failed to delete object"
  }
}

function getFileUrl(key: string, download = false): string {
  const params = new URLSearchParams({ key })
  if (selectedBinding.value) params.set("binding", selectedBinding.value)
  if (download) params.set("download", "1")
  return `/__flare/api/console/blob?${params.toString()}`
}

function openPreview(item: BlobObjectItem) {
  previewItem.value = item
  isPreviewOpen.value = true
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatUtc(iso?: string): string {
  if (!iso) return "—"
  return `${iso.replace("T", " ").slice(0, 19)} UTC`
}
</script>

<template>
  <ConsoleShell title="R2 Storage">
    <template #actions>
      <UButton
        size="xs"
        variant="outline"
        color="neutral"
        icon="i-lucide-refresh-cw"
        :loading="blobLoading"
        label="Refresh"
        @click="loadObjects()"
      />
    </template>

    <div class="space-y-6">
      <UAlert v-if="blobError" color="error" variant="subtle" :title="blobError" />

      <div v-if="buckets.length > 0" class="flex flex-wrap items-center gap-2">
        <UButton
          v-for="b in buckets"
          :key="b.binding"
          size="xs"
          :variant="selectedBinding === b.binding ? 'solid' : 'outline'"
          :color="selectedBinding === b.binding ? 'primary' : 'neutral'"
          @click="
            () => {
              selectedBinding = b.binding
              loadObjects()
            }
          "
        >
          <span>{{ b.binding }}</span>
          <span v-if="b.isPrimary" class="opacity-75">(primary)</span>
        </UButton>
      </div>

      <UCard v-if="buckets.length === 0 && !blobLoading">
        <div class="text-sm text-muted">
          No R2 buckets configured. Enable <code>blob: true</code> in <code>nuxt.config.ts</code> or
          add files in <code>blob/</code>.
        </div>
      </UCard>

      <UCard v-else>
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-2 flex-1 min-w-60">
              <UInput
                v-model="blobPrefix"
                placeholder="Filter by key prefix..."
                icon="i-lucide-search"
                size="sm"
                class="flex-1 max-w-sm"
                @keyup.enter="loadObjects()"
              />
              <UButton
                size="sm"
                variant="outline"
                color="neutral"
                label="Filter"
                @click="loadObjects()"
              />
            </div>
            <UButton
              size="sm"
              color="primary"
              icon="i-lucide-upload"
              label="Upload File"
              @click="isUploadModalOpen = true"
            />
          </div>
        </template>

        <div v-if="objects.length === 0" class="py-8 text-center text-sm text-muted">
          {{ blobLoading ? "Loading objects..." : "No objects found in this bucket." }}
        </div>

        <div v-else class="divide-y divide-default">
          <div
            v-for="item in objects"
            :key="item.key"
            class="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
          >
            <div class="flex items-center gap-3 min-w-0">
              <UIcon
                :name="item.contentType?.startsWith('image/') ? 'i-lucide-image' : 'i-lucide-file'"
                class="size-4 text-muted shrink-0"
              />
              <div class="min-w-0">
                <button
                  type="button"
                  class="text-sm font-mono font-medium hover:text-primary truncate block text-left"
                  @click="openPreview(item)"
                >
                  {{ item.key }}
                </button>
                <div class="text-xs text-muted mt-0.5 flex flex-wrap items-center gap-3">
                  <span>{{ formatBytes(item.size) }}</span>
                  <span>{{ item.contentType }}</span>
                  <span>{{ formatUtc(item.uploaded) }}</span>
                </div>
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-lucide-eye"
                @click="openPreview(item)"
              />
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-lucide-download"
                :to="getFileUrl(item.key, true)"
                target="_blank"
              />
              <UButton
                size="xs"
                variant="ghost"
                color="error"
                icon="i-lucide-trash-2"
                @click="deleteObject(item.key)"
              />
            </div>
          </div>
        </div>

        <template v-if="truncated" #footer>
          <div class="flex justify-center">
            <UButton
              size="xs"
              variant="outline"
              color="neutral"
              :loading="blobLoading"
              label="Load More"
              @click="loadObjects(true)"
            />
          </div>
        </template>
      </UCard>

      <UModal v-model:open="isUploadModalOpen" title="Upload to R2">
        <template #body>
          <div class="space-y-4">
            <div>
              <label class="block text-xs font-medium mb-1">Optional Prefix (folder)</label>
              <UInput v-model="uploadPrefix" placeholder="e.g. images or avatars" class="w-full" />
            </div>
            <div>
              <label class="block text-xs font-medium mb-1">File</label>
              <input type="file" class="text-sm w-full" @change="onFileChange" />
            </div>
          </div>
        </template>
        <template #footer>
          <div class="flex justify-end gap-2 w-full">
            <UButton
              color="neutral"
              variant="ghost"
              label="Cancel"
              @click="isUploadModalOpen = false"
            />
            <UButton
              color="primary"
              :loading="uploading"
              :disabled="!uploadFile"
              label="Upload"
              @click="submitUpload()"
            />
          </div>
        </template>
      </UModal>

      <UModal v-model:open="isPreviewOpen" :title="previewItem?.key || 'Object Preview'">
        <template #body>
          <div v-if="previewItem" class="space-y-4">
            <img
              v-if="previewItem.contentType?.startsWith('image/')"
              :src="getFileUrl(previewItem.key)"
              :alt="previewItem.key"
              class="max-h-80 mx-auto rounded border border-default object-contain"
            />
            <div class="text-xs text-muted space-y-1 font-mono">
              <div>Size: {{ formatBytes(previewItem.size) }}</div>
              <div>Type: {{ previewItem.contentType }}</div>
              <div>Uploaded: {{ formatUtc(previewItem.uploaded) }}</div>
            </div>
          </div>
        </template>
        <template #footer>
          <div class="flex items-center justify-between w-full">
            <UButton
              v-if="previewItem"
              color="error"
              variant="ghost"
              label="Delete"
              @click="deleteObject(previewItem.key)"
            />
            <div class="flex items-center gap-2">
              <UButton
                v-if="previewItem"
                variant="outline"
                color="neutral"
                label="Download"
                :to="getFileUrl(previewItem.key, true)"
                target="_blank"
              />
              <UButton
                color="neutral"
                variant="ghost"
                label="Close"
                @click="isPreviewOpen = false"
              />
            </div>
          </div>
        </template>
      </UModal>
    </div>
  </ConsoleShell>
</template>
