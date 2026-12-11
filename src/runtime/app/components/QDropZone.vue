<script lang="ts" setup>
import { ref } from "vue"

import { fileToDataUrl, urlToDataUrl } from "../composables/studio"

const props = withDefaults(
  defineProps<{
    accept?: string
    disabled?: boolean
    multiple?: boolean
    maxSize?: number
    showUrlInput?: boolean
    label?: string
    hint?: string
  }>(),
  {
    accept: "image/*",
    disabled: false,
    multiple: false,
    showUrlInput: true,
    label: "Drop an image here",
    hint: "Supports PNG, JPG, WebP or paste from clipboard",
  },
)

const emit = defineEmits<{
  load: [dataUrl: string, file?: File]
  files: [files: File[]]
  error: [message: string]
}>()

const isDragging = ref(false)
const urlInput = ref("")
const urlError = ref("")
const isLoadingUrl = ref(false)
const fileInputRef = ref<HTMLInputElement>()

function validateFile(file: File): boolean {
  if (props.maxSize && file.size > props.maxSize) {
    const mb = (props.maxSize / (1024 * 1024)).toFixed(1)
    const msg = `File exceeds maximum size of ${mb} MB`
    urlError.value = msg
    emit("error", msg)
    return false
  }
  return true
}

async function handleFiles(fileList: File[] | null) {
  if (props.disabled || !fileList || fileList.length === 0) return
  urlError.value = ""

  const valid = fileList.filter(validateFile)
  if (valid.length === 0) return

  emit("files", valid)

  const first = valid[0]
  if (first && first.type.startsWith("image/")) {
    try {
      const dataUrl = await fileToDataUrl(first)
      emit("load", dataUrl, first)
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to read file"
      urlError.value = msg
      emit("error", msg)
    }
  }
}

function onDragOver(e: DragEvent) {
  if (props.disabled) return
  e.preventDefault()
  isDragging.value = true
}

function onDragLeave(e: DragEvent) {
  if (e.currentTarget === e.target) {
    isDragging.value = false
  }
}

async function onDrop(e: DragEvent) {
  e.preventDefault()
  isDragging.value = false
  if (props.disabled) return
  const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : null
  await handleFiles(files)
}

async function onPaste(e: ClipboardEvent) {
  if (props.disabled) return
  const items = e.clipboardData?.files
  if (items && items.length > 0) {
    await handleFiles(Array.from(items))
  }
}

async function onFileChange(e: Event) {
  const target = e.target as HTMLInputElement
  const files = target.files ? Array.from(target.files) : null
  await handleFiles(files)
  if (fileInputRef.value) fileInputRef.value.value = ""
}

async function loadFromUrl() {
  urlError.value = ""
  const url = urlInput.value.trim()
  if (!url) return
  isLoadingUrl.value = true
  try {
    const dataUrl = await urlToDataUrl(url)
    emit("load", dataUrl)
    urlInput.value = ""
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load image from URL"
    urlError.value = msg
    emit("error", msg)
  } finally {
    isLoadingUrl.value = false
  }
}

function openFilePicker() {
  if (!props.disabled) fileInputRef.value?.click()
}

defineExpose({
  openFilePicker,
})
</script>

<template>
  <div
    class="q-dropzone"
    :class="{ 'is-dragging': isDragging, 'is-disabled': disabled }"
    tabindex="0"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
    @paste="onPaste"
  >
    <input
      ref="fileInputRef"
      type="file"
      :accept="accept"
      :multiple="multiple"
      :disabled="disabled"
      class="q-dropzone-input"
      @change="onFileChange"
    />

    <slot :open-file-picker="openFilePicker" :is-dragging="isDragging">
      <div class="q-dropzone-body">
        <div class="q-dropzone-icon" aria-hidden="true">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" x2="12" y1="3" y2="15" />
          </svg>
        </div>

        <p class="q-dropzone-title">{{ label }}</p>
        <p class="q-dropzone-hint">{{ hint }}</p>

        <UButton
          icon="i-lucide-upload"
          label="Choose File"
          color="primary"
          variant="solid"
          size="sm"
          :disabled="disabled"
          @click="openFilePicker"
        />

        <div v-if="showUrlInput" class="q-dropzone-url">
          <UInput
            v-model="urlInput"
            type="url"
            placeholder="Or paste image URL..."
            size="sm"
            :disabled="disabled || isLoadingUrl"
            class="flex-1"
            @keydown.enter.prevent="loadFromUrl"
          />
          <UButton
            :label="isLoadingUrl ? 'Loading...' : 'Load'"
            :loading="isLoadingUrl"
            color="neutral"
            variant="outline"
            size="sm"
            :disabled="disabled || isLoadingUrl || !urlInput.trim()"
            @click="loadFromUrl"
          />
        </div>

        <p v-if="urlError" class="q-dropzone-error">{{ urlError }}</p>
      </div>
    </slot>
  </div>
</template>

<style scoped>
.q-dropzone {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 220px;
  border: 2px dashed var(--ui-border-accented, #cbd5e1);
  border-radius: 0.75rem;
  background: var(--ui-bg-elevated, transparent);
  transition:
    border-color 0.2s,
    background-color 0.2s;
  outline: none;
}
.q-dropzone.is-dragging {
  border-color: var(--ui-primary, #3b82f6);
  background: color-mix(in srgb, var(--ui-primary, #3b82f6) 8%, transparent);
}
.q-dropzone.is-disabled {
  opacity: 0.5;
  pointer-events: none;
}
.q-dropzone-input {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}
.q-dropzone-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.625rem;
  padding: 1.5rem;
  text-align: center;
  width: 100%;
  max-width: 24rem;
}
.q-dropzone-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 3.5rem;
  height: 3.5rem;
  border-radius: 9999px;
  color: var(--ui-primary, #3b82f6);
  background: color-mix(in srgb, var(--ui-primary, #3b82f6) 14%, transparent);
}
.q-dropzone-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--ui-text-highlighted, inherit);
}
.q-dropzone-hint {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--ui-text-muted, #64748b);
}
.q-dropzone-btn {
  margin-top: 0.25rem;
  padding: 0.5rem 1rem;
  border-radius: 0.5rem;
  border: 1px solid var(--ui-border, #cbd5e1);
  background: var(--ui-bg, #ffffff);
  color: var(--ui-text-highlighted, #0f172a);
  font-size: 0.875rem;
  font-weight: 500;
  cursor: pointer;
}
.q-dropzone-btn:hover:not(:disabled) {
  border-color: var(--ui-primary, #3b82f6);
}
.q-dropzone-url {
  display: flex;
  gap: 0.375rem;
  width: 100%;
  margin-top: 0.5rem;
}
.q-dropzone-url-input {
  flex: 1;
  min-width: 0;
  padding: 0.375rem 0.625rem;
  border-radius: 0.375rem;
  border: 1px solid var(--ui-border, #cbd5e1);
  background: var(--ui-bg, transparent);
  color: inherit;
  font-size: 0.8125rem;
}
.q-dropzone-url-btn {
  padding: 0.375rem 0.75rem;
  border-radius: 0.375rem;
  border: none;
  background: var(--ui-primary, #3b82f6);
  color: #ffffff;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
}
.q-dropzone-url-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.q-dropzone-error {
  margin: 0.25rem 0 0;
  font-size: 0.75rem;
  color: var(--ui-error, #ef4444);
}
</style>
