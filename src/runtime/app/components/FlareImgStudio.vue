<script lang="ts" setup>
import { computed, onMounted, ref, watch } from "vue"

import type {
  StudioCropConfig,
  StudioCropResult,
  StudioExportConfig,
  StudioTool,
  StudioToolbarConfig,
  StudioZoomConfig,
} from "../../../types/studio"
import type { UploadedFile } from "../composables/storage"
import { dataUrlToFile, downloadStudioFile, useStudioUpload } from "../composables/studio"
import FlareDropZone from "./FlareDropZone.vue"
import FlareImgCropper from "./FlareImgCropper.vue"

const props = withDefaults(
  defineProps<{
    src?: string
    accept?: string
    crop?: boolean | StudioCropConfig
    zoom?: boolean | StudioZoomConfig
    toolbar?: boolean | StudioToolbarConfig
    export?: StudioExportConfig
    disabled?: boolean
    hideActions?: boolean
    /** Upload endpoint for built-in NuxtFlare Blob upload */
    uploadEndpoint?: string
    /** Filename prefix when uploading or downloading */
    filename?: string
    /** Auto-upload to NuxtFlare Blob immediately after crop apply */
    autoUpload?: boolean
  }>(),
  {
    src: "",
    accept: "image/*",
    crop: true,
    zoom: false,
    toolbar: true,
    disabled: false,
    hideActions: undefined,
    uploadEndpoint: "/api/storage/upload",
    filename: "image",
    autoUpload: false,
  },
)

const emit = defineEmits<{
  "update:src": [dataUrl: string]
  "crop:apply": [result: StudioCropResult]
  "crop:cancel": []
  uploaded: [file: UploadedFile]
  error: [message: string]
  reset: []
}>()

const isMounted = ref(false)
onMounted(() => {
  isMounted.value = true
})

const internalSrc = ref(props.src)
const activeTool = defineModel<StudioTool>("activeTool", { default: "none" })
const cropperRef = ref<InstanceType<typeof FlareImgCropper>>()

watch(
  () => props.src,
  (val) => {
    if (val !== undefined) internalSrc.value = val
  },
)

const normalizedCrop = computed<StudioCropConfig>(() =>
  typeof props.crop === "object" && props.crop !== null ? props.crop : {},
)

const normalizedZoom = computed<StudioZoomConfig | false>(() => {
  if (props.zoom === false) return false
  if (props.zoom === true) return {}
  return props.zoom || {}
})

const isCropEnabled = computed(() => !!props.crop)
const isCropping = computed(() => activeTool.value === "crop" && isCropEnabled.value)

const toolbarConfig = computed<StudioToolbarConfig>(() => {
  const defaults: StudioTool[] = isCropEnabled.value ? ["crop", "download"] : ["download"]
  if (typeof props.toolbar === "object" && props.toolbar !== null) {
    return {
      show: props.toolbar.show ?? true,
      items: props.toolbar.items ?? defaults,
    }
  }
  return {
    show: props.toolbar !== false,
    items: defaults,
  }
})

const { uploadDataUrl, uploading, progress } = useStudioUpload({
  endpoint: props.uploadEndpoint,
  format: props.export?.defaultFormat || normalizedCrop.value.format || "image/webp",
  quality: props.export?.quality ?? normalizedCrop.value.quality ?? 0.9,
})

function onDropLoad(dataUrl: string) {
  internalSrc.value = dataUrl
  emit("update:src", dataUrl)
  if (isCropEnabled.value) {
    activeTool.value = "crop"
  }
}

async function onCropApply(result: StudioCropResult) {
  internalSrc.value = result.dataUrl
  activeTool.value = "none"
  emit("update:src", result.dataUrl)
  emit("crop:apply", result)

  if (props.autoUpload) {
    await triggerUpload(result.dataUrl)
  }
}

function onCropCancel() {
  activeTool.value = "none"
  emit("crop:cancel")
}

async function triggerDownload() {
  if (!internalSrc.value) return
  const format = props.export?.defaultFormat || normalizedCrop.value.format || "image/webp"
  const quality = props.export?.quality ?? normalizedCrop.value.quality ?? 0.9
  const file = await dataUrlToFile(internalSrc.value, props.filename, format, quality)
  if (file) downloadStudioFile(file)
}

async function triggerUpload(srcOverride?: string) {
  const target = srcOverride || internalSrc.value
  if (!target) return
  try {
    const uploaded = await uploadDataUrl(target, props.filename)
    emit("uploaded", uploaded)
  } catch (err) {
    emit("error", err instanceof Error ? err.message : "Upload failed")
  }
}

function applyCrop() {
  cropperRef.value?.apply()
}

async function getFile(name?: string, format?: string, quality?: number): Promise<File | null> {
  if (!internalSrc.value) return null
  const fmt = format || props.export?.defaultFormat || normalizedCrop.value.format || "image/webp"
  const q = quality ?? props.export?.quality ?? normalizedCrop.value.quality ?? 0.9
  return dataUrlToFile(internalSrc.value, name || props.filename, fmt, q)
}

function resetStudio() {
  internalSrc.value = ""
  activeTool.value = "none"
  emit("update:src", "")
  emit("reset")
}

defineExpose({
  applyCrop,
  getFile,
  upload: triggerUpload,
  download: triggerDownload,
  reset: resetStudio,
})
</script>

<template>
  <div class="q-image-studio">
    <template v-if="!isMounted">
      <div class="q-studio-skeleton" />
    </template>

    <template v-else-if="!internalSrc">
      <FlareDropZone
        :accept="accept"
        :disabled="disabled"
        @load="onDropLoad"
        @error="(msg) => emit('error', msg)"
      />
    </template>

    <template v-else-if="isCropping">
      <FlareImgCropper
        ref="cropperRef"
        :src="internalSrc"
        :crop="normalizedCrop"
        :zoom="normalizedZoom"
        :hide-actions="hideActions"
        @apply="onCropApply"
        @cancel="onCropCancel"
      />
    </template>

    <template v-else>
      <div class="q-studio-preview-wrap">
        <img :src="internalSrc" alt="Studio preview" class="q-studio-preview" />

        <div v-if="toolbarConfig.show" class="q-studio-toolbar">
          <UButton
            v-if="isCropEnabled"
            icon="i-lucide-crop"
            label="Crop"
            size="xs"
            color="neutral"
            variant="outline"
            :disabled="disabled || uploading"
            @click="activeTool = 'crop'"
          />
          <UButton
            icon="i-lucide-download"
            label="Download"
            size="xs"
            color="neutral"
            variant="outline"
            :disabled="disabled || uploading"
            @click="triggerDownload"
          />
          <UButton
            v-if="toolbarConfig.items?.includes('upload')"
            icon="i-lucide-upload"
            :label="uploading ? `Uploading ${progress}%` : 'Upload'"
            :loading="uploading"
            size="xs"
            color="primary"
            variant="solid"
            :disabled="disabled || uploading"
            @click="() => triggerUpload()"
          />
          <UButton
            icon="i-lucide-refresh-cw"
            label="Change"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="disabled || uploading"
            @click="resetStudio"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.q-image-studio {
  width: 100%;
}
.q-studio-skeleton {
  width: 100%;
  min-height: 220px;
  border-radius: 0.75rem;
  background: var(--ui-bg-elevated, rgba(148, 163, 184, 0.12));
}
.q-studio-preview-wrap {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.q-studio-preview {
  display: block;
  width: 100%;
  max-height: 420px;
  object-fit: contain;
  border-radius: 0.75rem;
  background: #0f172a;
}
.q-studio-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.q-studio-btn {
  padding: 0.4375rem 0.875rem;
  border-radius: 0.5rem;
  border: 1px solid var(--ui-border, #cbd5e1);
  background: var(--ui-bg, transparent);
  color: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
}
.q-studio-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.q-studio-btn-primary {
  border-color: var(--ui-primary, #3b82f6);
  background: var(--ui-primary, #3b82f6);
  color: #ffffff;
}
</style>
