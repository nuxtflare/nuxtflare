<script setup lang="ts">
import type { StudioCropResult } from "../../../src/types/studio"

const activeTab = ref("studio")
const tabs = [
  { label: "FlareImgStudio", value: "studio", icon: "i-lucide-wand-sparkles" },
  { label: "FlareImgCropper", value: "cropper", icon: "i-lucide-crop" },
  { label: "FlareDropZone", value: "dropzone", icon: "i-lucide-upload" },
]

// ── 1. FlareImgStudio ──
const studioSrc = ref("")
const lastStudioResult = ref<StudioCropResult | null>(null)
const lastUploadedUrl = ref("")
const studioLogs = ref<string[]>([])

function logStudio(msg: string) {
  studioLogs.value.unshift(`[${new Date().toLocaleTimeString()}] ${msg}`)
}

// ── 2. FlareImgCropper standalone ──
const sampleSvg =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#10b981"/>
          <stop offset="50%" stop-color="#0ea5e9"/>
          <stop offset="100%" stop-color="#6366f1"/>
        </linearGradient>
      </defs>
      <rect width="800" height="500" fill="url(#g)"/>
      <circle cx="400" cy="250" r="140" fill="rgba(255,255,255,0.2)"/>
      <text x="400" y="265" font-family="sans-serif" font-size="42" font-weight="bold" fill="#ffffff" text-anchor="middle">NuxtFlare Studio</text>
    </svg>`,
  )
const cropperSrc = ref(sampleSvg)
const cropShape = ref<"rect" | "round">("rect")
const croppedPreview = ref("")

function onCropperApply(result: StudioCropResult) {
  croppedPreview.value = result.dataUrl
  logStudio(`Cropper applied (${result.outWidth}x${result.outHeight})`)
}

// ── 3. FlareDropZone standalone ──
const dropPreview = ref("")
const dropLogs = ref<string[]>([])
function onDropLoad(dataUrl: string) {
  dropPreview.value = dataUrl
  dropLogs.value.unshift(
    `[${new Date().toLocaleTimeString()}] Loaded Data URL (${Math.round(dataUrl.length / 1024)} KB)`,
  )
}
</script>

<template>
  <PlaygroundPanel
    title="Studio Components"
    description="Interactive playground for <FlareImgStudio>, <FlareImgCropper>, and <FlareDropZone>."
    icon="i-lucide-wand-sparkles"
  >
    <div class="space-y-6">
      <UTabs v-model="activeTab" :items="tabs" />

      <!-- Tab 1: FlareImgStudio -->
      <UCard v-if="activeTab === 'studio'">
        <template #header>
          <div class="flex items-center justify-between">
            <div>
              <h3 class="font-semibold">Composite &lt;FlareImgStudio&gt;</h3>
              <p class="text-xs text-muted">
                Drop/paste/URL → Crop → Preview → Download or Upload to NuxtFlare Blob
              </p>
            </div>
            <UBadge v-if="lastUploadedUrl" color="success" variant="subtle">Uploaded</UBadge>
          </div>
        </template>

        <div class="grid gap-6 lg:grid-cols-2">
          <FlareImgStudio
            v-model:src="studioSrc"
            :crop="{
              presets: [
                { label: 'Free', value: null },
                { label: '16:9', value: 16 / 9 },
                { label: '1:1', value: 1 },
                { label: '4:5', value: 4 / 5 },
              ],
            }"
            :zoom="{ min: 1, max: 3 }"
            :toolbar="{ show: true, items: ['crop', 'download', 'upload'] }"
            filename="playground-studio"
            @crop:apply="
              (r) => {
                lastStudioResult = r
                logStudio(`crop:apply ${r.outWidth}x${r.outHeight}`)
              }
            "
            @uploaded="
              (f) => {
                lastUploadedUrl = f.url
                logStudio(`uploaded -> ${f.url}`)
              }
            "
            @error="(msg) => logStudio(`error: ${msg}`)"
            @reset="() => logStudio('reset')"
          />

          <div class="space-y-3">
            <div class="text-sm font-medium">Event Log</div>
            <div
              class="rounded-lg border border-default bg-muted/40 p-3 text-xs font-mono min-h-40 max-h-64 overflow-y-auto space-y-1"
            >
              <div v-if="!studioLogs.length" class="text-muted">
                Interact with FlareImgStudio to see events...
              </div>
              <div v-for="(entry, i) in studioLogs" :key="i">{{ entry }}</div>
            </div>
            <div v-if="lastStudioResult" class="text-xs text-muted">
              Last crop: {{ lastStudioResult.outWidth }} × {{ lastStudioResult.outHeight }}px
            </div>
          </div>
        </div>
      </UCard>

      <!-- Tab 2: FlareImgCropper -->
      <UCard v-else-if="activeTab === 'cropper'">
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="font-semibold">Standalone &lt;FlareImgCropper&gt;</h3>
              <p class="text-xs text-muted">
                Canvas cropper with aspect presets, wheel zoom, rotation, and shape toggle
              </p>
            </div>
            <div class="flex items-center gap-2">
              <UButton
                size="xs"
                :color="cropShape === 'rect' ? 'primary' : 'neutral'"
                :variant="cropShape === 'rect' ? 'solid' : 'outline'"
                label="Rect"
                @click="cropShape = 'rect'"
              />
              <UButton
                size="xs"
                :color="cropShape === 'round' ? 'primary' : 'neutral'"
                :variant="cropShape === 'round' ? 'solid' : 'outline'"
                label="Round"
                @click="cropShape = 'round'"
              />
            </div>
          </div>
        </template>

        <div class="grid gap-6 lg:grid-cols-2">
          <div class="h-96">
            <FlareImgCropper
              :src="cropperSrc"
              :crop="{
                shape: cropShape,
                presets: [
                  { label: 'Free', value: null },
                  { label: '1:1', value: 1 },
                  { label: '16:9', value: 16 / 9 },
                  { label: '4:3', value: 4 / 3 },
                ],
              }"
              :zoom="{ min: 1, max: 3 }"
              @apply="onCropperApply"
            />
          </div>

          <div class="space-y-3">
            <div class="text-sm font-medium">Cropped Output Preview</div>
            <div
              class="flex items-center justify-center rounded-xl border border-default bg-muted/30 p-4 min-h-64"
            >
              <img
                v-if="croppedPreview"
                :src="croppedPreview"
                alt="Cropped output"
                class="max-h-72 rounded-lg shadow"
                :class="{ 'rounded-full': cropShape === 'round' }"
              />
              <span v-else class="text-xs text-muted">Click "Apply Crop" to preview output</span>
            </div>
          </div>
        </div>
      </UCard>

      <!-- Tab 3: FlareDropZone -->
      <UCard v-else>
        <template #header>
          <div>
            <h3 class="font-semibold">Standalone &lt;FlareDropZone&gt;</h3>
            <p class="text-xs text-muted">
              Drag & drop, paste, file picker, and URL loader with maxSize validation
            </p>
          </div>
        </template>

        <div class="grid gap-6 lg:grid-cols-2">
          <FlareDropZone
            :max-size="5 * 1024 * 1024"
            @load="onDropLoad"
            @error="(msg) => dropLogs.unshift(`Error: ${msg}`)"
          />

          <div class="space-y-3">
            <div class="text-sm font-medium">Loaded Preview & Log</div>
            <div v-if="dropPreview" class="rounded-xl border border-default p-3">
              <img :src="dropPreview" alt="Drop preview" class="max-h-56 mx-auto rounded-lg" />
            </div>
            <div
              class="rounded-lg border border-default bg-muted/40 p-3 text-xs font-mono min-h-24 space-y-1"
            >
              <div v-if="!dropLogs.length" class="text-muted">
                Drop, paste, or load an image URL...
              </div>
              <div v-for="(entry, i) in dropLogs" :key="i">{{ entry }}</div>
            </div>
          </div>
        </div>
      </UCard>
    </div>
  </PlaygroundPanel>
</template>
