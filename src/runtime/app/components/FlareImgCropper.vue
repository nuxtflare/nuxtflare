<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue"

import type { StudioCropConfig, StudioCropResult, StudioZoomConfig } from "../../../types/studio"
import { parseAspectRatio } from "../composables/studio"

const props = defineProps<{
  src: string
  crop?: StudioCropConfig
  zoom?: StudioZoomConfig | boolean
  hideActions?: boolean
}>()

const emit = defineEmits<{
  apply: [result: StudioCropResult]
  cancel: []
  ready: []
}>()

const config = computed(() => ({
  aspect: props.crop?.aspect ?? null,
  presets: props.crop?.presets ?? [],
  shape: props.crop?.shape ?? "rect",
  fixed: props.crop?.fixed ?? false,
  naked: props.crop?.naked ?? false,
  zoom: props.zoom === false ? false : typeof props.zoom === "object" ? props.zoom : {},
  size: props.crop?.size,
  width: props.crop?.width,
  height: props.crop?.height,
  format: props.crop?.format ?? (props.crop?.shape === "round" ? "image/png" : "image/webp"),
  quality: props.crop?.quality ?? 0.9,
}))

const activeAspect = ref<number | null>(
  config.value.shape === "round"
    ? 1
    : (parseAspectRatio(config.value.aspect) ??
        (config.value.width && config.value.height
          ? config.value.width / config.value.height
          : null)),
)

const rotation = ref(0)
const containerRef = ref<HTMLElement>()
const canvasRef = ref<HTMLCanvasElement>()
const imgRef = ref<HTMLImageElement>()
const hoverCursor = ref("default")

let ctx: CanvasRenderingContext2D | null = null
let resizeObserver: ResizeObserver | null = null
let dragAction = ""
let startMouseX = 0
let startMouseY = 0
let lastBaseScale = 0
let startCrop = { x: 0, y: 0, w: 0, h: 0 }
let startImg = { x: 0, y: 0, w: 0, h: 0 }

const imgState = reactive({ x: 0, y: 0, w: 0, h: 0, scale: 0 })
const cropState = reactive({ x: 0, y: 0, w: 0, h: 0 })

const HANDLE_SIZE = 12

function getRotatedDimensions() {
  const img = imgRef.value
  if (!img) return { w: 0, h: 0 }
  const swapped = rotation.value % 180 !== 0
  return {
    w: swapped ? img.naturalHeight : img.naturalWidth,
    h: swapped ? img.naturalWidth : img.naturalHeight,
  }
}

function getBounds() {
  if (!canvasRef.value) return { left: 0, top: 0, right: 0, bottom: 0, w: 0, h: 0 }
  const cw = canvasRef.value.width
  const ch = canvasRef.value.height
  if (config.value.naked) {
    return { left: 0, top: 0, right: cw, bottom: ch, w: cw, h: ch }
  }
  const pad = 20
  return {
    left: Math.max(pad, imgState.x),
    top: Math.max(pad, imgState.y),
    right: Math.min(cw - pad, imgState.x + imgState.w),
    bottom: Math.min(ch - pad, imgState.y + imgState.h),
    w: Math.min(cw - pad * 2, imgState.w),
    h: Math.min(ch - pad * 2, imgState.h),
  }
}

function applyAspect() {
  const aspect = activeAspect.value
  if (!aspect || !canvasRef.value) return
  const bounds = getBounds()
  const maxW = bounds.w
  const maxH = bounds.h
  if (maxW <= 0 || maxH <= 0) return

  let w = cropState.w
  let h = w / aspect
  if (h > maxH) {
    h = maxH
    w = h * aspect
  }
  if (w > maxW) {
    w = maxW
    h = w / aspect
  }
  const cx = cropState.x + cropState.w / 2
  const cy = cropState.y + cropState.h / 2
  cropState.w = Math.max(40, w)
  cropState.h = Math.max(40, h)
  cropState.x = Math.max(bounds.left, Math.min(cx - cropState.w / 2, bounds.right - cropState.w))
  cropState.y = Math.max(bounds.top, Math.min(cy - cropState.h / 2, bounds.bottom - cropState.h))
  draw()
}

function initLayout(resetCrop = true) {
  const container = containerRef.value
  const canvas = canvasRef.value
  const img = imgRef.value
  if (!container || !canvas || !img || !img.naturalWidth) return

  const cw = container.clientWidth
  const ch = container.clientHeight
  if (cw <= 0 || ch <= 0) return

  canvas.width = cw
  canvas.height = ch

  const { w: natW, h: natH } = getRotatedDimensions()
  const pad = config.value.naked ? 0 : 24
  const availW = Math.max(40, cw - pad * 2)
  const availH = Math.max(40, ch - pad * 2)

  const baseScale = Math.min(availW / natW, availH / natH)
  lastBaseScale = baseScale

  if (resetCrop || imgState.scale === 0) {
    imgState.scale = baseScale
    imgState.w = natW * baseScale
    imgState.h = natH * baseScale
    imgState.x = (cw - imgState.w) / 2
    imgState.y = (ch - imgState.h) / 2

    const bounds = getBounds()
    const targetAspect = activeAspect.value
    if (targetAspect) {
      let cwBox = bounds.w * 0.85
      let chBox = cwBox / targetAspect
      if (chBox > bounds.h * 0.85) {
        chBox = bounds.h * 0.85
        cwBox = chBox * targetAspect
      }
      cropState.w = cwBox
      cropState.h = chBox
    } else {
      cropState.w = bounds.w * 0.85
      cropState.h = bounds.h * 0.85
    }
    cropState.x = (cw - cropState.w) / 2
    cropState.y = (ch - cropState.h) / 2
  } else {
    imgState.w = natW * imgState.scale
    imgState.h = natH * imgState.scale
    imgState.x = (cw - imgState.w) / 2
    imgState.y = (ch - imgState.h) / 2
  }

  draw()
}

function draw() {
  const canvas = canvasRef.value
  const img = imgRef.value
  if (!ctx || !canvas || !img) return

  const cw = canvas.width
  const ch = canvas.height
  ctx.clearRect(0, 0, cw, ch)

  // Draw rotated image
  ctx.save()
  const centerX = imgState.x + imgState.w / 2
  const centerY = imgState.y + imgState.h / 2
  ctx.translate(centerX, centerY)
  ctx.rotate((rotation.value * Math.PI) / 180)
  const drawW = rotation.value % 180 !== 0 ? imgState.h : imgState.w
  const drawH = rotation.value % 180 !== 0 ? imgState.w : imgState.h
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH)
  ctx.restore()

  // Darken outside crop box
  ctx.save()
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)"
  ctx.beginPath()
  ctx.rect(0, 0, cw, ch)
  if (config.value.shape === "round") {
    const rx = cropState.w / 2
    const ry = cropState.h / 2
    ctx.ellipse(cropState.x + rx, cropState.y + ry, rx, ry, 0, 0, Math.PI * 2, true)
  } else {
    ctx.rect(cropState.x, cropState.y, cropState.w, cropState.h)
  }
  ctx.fill("evenodd")
  ctx.restore()

  // Crop border & rule-of-thirds grid
  ctx.save()
  ctx.strokeStyle = "#ffffff"
  ctx.lineWidth = 1.5
  if (config.value.shape === "round") {
    const rx = cropState.w / 2
    const ry = cropState.h / 2
    ctx.beginPath()
    ctx.ellipse(cropState.x + rx, cropState.y + ry, rx, ry, 0, 0, Math.PI * 2)
    ctx.stroke()
  } else {
    ctx.strokeRect(cropState.x, cropState.y, cropState.w, cropState.h)
    ctx.strokeStyle = "rgba(255, 255, 255, 0.25)"
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let i = 1; i <= 2; i++) {
      const gx = cropState.x + (cropState.w / 3) * i
      const gy = cropState.y + (cropState.h / 3) * i
      ctx.moveTo(gx, cropState.y)
      ctx.lineTo(gx, cropState.y + cropState.h)
      ctx.moveTo(cropState.x, gy)
      ctx.lineTo(cropState.x + cropState.w, gy)
    }
    ctx.stroke()
  }

  // Corner handles (when not fixed)
  if (!config.value.fixed) {
    ctx.fillStyle = "#ffffff"
    const hs = 8
    const corners: [number, number][] = [
      [cropState.x, cropState.y],
      [cropState.x + cropState.w, cropState.y],
      [cropState.x, cropState.y + cropState.h],
      [cropState.x + cropState.w, cropState.y + cropState.h],
    ]
    for (const [cx, cy] of corners) {
      ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs)
    }
  }
  ctx.restore()
}

function getHandleAt(mx: number, my: number): string {
  if (!config.value.fixed) {
    const hs = HANDLE_SIZE
    const { x, y, w, h } = cropState
    if (Math.abs(mx - x) <= hs && Math.abs(my - y) <= hs) return "nw"
    if (Math.abs(mx - (x + w)) <= hs && Math.abs(my - y) <= hs) return "ne"
    if (Math.abs(mx - x) <= hs && Math.abs(my - (y + h)) <= hs) return "sw"
    if (Math.abs(mx - (x + w)) <= hs && Math.abs(my - (y + h)) <= hs) return "se"
  }
  if (
    mx >= cropState.x &&
    mx <= cropState.x + cropState.w &&
    my >= cropState.y &&
    my <= cropState.y + cropState.h
  ) {
    return config.value.fixed ? "pan" : "move"
  }
  return config.value.zoom ? "pan" : ""
}

function cursorForAction(action: string): string {
  if (action === "nw" || action === "se") return "nwse-resize"
  if (action === "ne" || action === "sw") return "nesw-resize"
  if (action === "move" || action === "pan") return "grab"
  return "default"
}

function onPointerDown(e: PointerEvent) {
  const canvas = canvasRef.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  const mx = e.clientX - rect.left
  const my = e.clientY - rect.top

  dragAction = getHandleAt(mx, my)
  if (!dragAction) return
  canvas.setPointerCapture(e.pointerId)
  startMouseX = mx
  startMouseY = my
  startCrop = { ...cropState }
  startImg = { ...imgState }
}

function onPointerMove(e: PointerEvent) {
  const canvas = canvasRef.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  const mx = e.clientX - rect.left
  const my = e.clientY - rect.top

  if (!dragAction) {
    hoverCursor.value = cursorForAction(getHandleAt(mx, my))
    return
  }

  const dx = mx - startMouseX
  const dy = my - startMouseY
  const bounds = getBounds()

  if (dragAction === "move") {
    cropState.x = Math.max(bounds.left, Math.min(startCrop.x + dx, bounds.right - startCrop.w))
    cropState.y = Math.max(bounds.top, Math.min(startCrop.y + dy, bounds.bottom - startCrop.h))
  } else if (dragAction === "pan") {
    imgState.x = startImg.x + dx
    imgState.y = startImg.y + dy
  } else {
    const aspect = activeAspect.value
    let nx = startCrop.x
    let ny = startCrop.y
    let nw = startCrop.w
    let nh = startCrop.h
    const minSize = 40

    if (dragAction.includes("e"))
      nw = Math.max(minSize, Math.min(startCrop.w + dx, bounds.right - startCrop.x))
    if (dragAction.includes("s"))
      nh = Math.max(minSize, Math.min(startCrop.h + dy, bounds.bottom - startCrop.y))
    if (dragAction.includes("w")) {
      const maxDx = startCrop.w - minSize
      const clampedDx = Math.max(bounds.left - startCrop.x, Math.min(dx, maxDx))
      nx = startCrop.x + clampedDx
      nw = startCrop.w - clampedDx
    }
    if (dragAction.includes("n")) {
      const maxDy = startCrop.h - minSize
      const clampedDy = Math.max(bounds.top - startCrop.y, Math.min(dy, maxDy))
      ny = startCrop.y + clampedDy
      nh = startCrop.h - clampedDy
    }

    if (aspect) {
      nh = nw / aspect
      if (ny + nh > bounds.bottom) {
        nh = bounds.bottom - ny
        nw = nh * aspect
      }
      if (nx + nw > bounds.right) {
        nw = bounds.right - nx
        nh = nw / aspect
      }
    }

    cropState.x = nx
    cropState.y = ny
    cropState.w = Math.max(minSize, nw)
    cropState.h = Math.max(minSize, nh)
  }

  draw()
}

function onPointerUp(e: PointerEvent) {
  if (!dragAction) return
  canvasRef.value?.releasePointerCapture(e.pointerId)
  dragAction = ""
}

function onWheel(e: WheelEvent) {
  if (!config.value.zoom) return
  e.preventDefault()
  const step = (typeof config.value.zoom === "object" ? config.value.zoom.step : undefined) ?? 0.08
  const factor = e.deltaY < 0 ? 1 + step : 1 - step
  zoomBy(factor, e)
}

function zoomBy(factor: number, e?: WheelEvent) {
  if (!canvasRef.value || !imgRef.value) return
  const minZoom =
    (typeof config.value.zoom === "object" ? config.value.zoom.min : undefined) ??
    lastBaseScale * 0.5
  const maxZoom =
    (typeof config.value.zoom === "object" ? config.value.zoom.max : undefined) ??
    lastBaseScale * 10

  const nextScale = Math.max(minZoom, Math.min(maxZoom, imgState.scale * factor))
  const ratio = nextScale / imgState.scale
  const rect = canvasRef.value.getBoundingClientRect()
  const pivotX = e ? e.clientX - rect.left : canvasRef.value.width / 2
  const pivotY = e ? e.clientY - rect.top : canvasRef.value.height / 2

  const { w: natW, h: natH } = getRotatedDimensions()
  imgState.scale = nextScale
  imgState.w = natW * nextScale
  imgState.h = natH * nextScale
  imgState.x = pivotX - (pivotX - imgState.x) * ratio
  imgState.y = pivotY - (pivotY - imgState.y) * ratio
  draw()
}

function rotateLeft() {
  rotation.value = (rotation.value - 90 + 360) % 360
  initLayout(true)
}

function rotateRight() {
  rotation.value = (rotation.value + 90) % 360
  initLayout(true)
}

function reset() {
  rotation.value = 0
  initLayout(true)
}

function setAspect(val: string | number | null) {
  if (config.value.shape === "round") return
  activeAspect.value = parseAspectRatio(val)
  applyAspect()
}

function apply() {
  const img = imgRef.value
  if (!img || imgState.scale <= 0) return

  const relX = (cropState.x - imgState.x) / imgState.scale
  const relY = (cropState.y - imgState.y) / imgState.scale
  const relW = cropState.w / imgState.scale
  const relH = cropState.h / imgState.scale

  const outW = config.value.width ?? config.value.size ?? Math.max(1, Math.round(relW))
  const outH = config.value.height ?? config.value.size ?? Math.max(1, Math.round(relH))

  const outCanvas = document.createElement("canvas")
  outCanvas.width = outW
  outCanvas.height = outH
  const outCtx = outCanvas.getContext("2d")
  if (!outCtx) return

  if (config.value.shape === "round") {
    outCtx.beginPath()
    outCtx.arc(outW / 2, outH / 2, Math.min(outW, outH) / 2, 0, Math.PI * 2)
    outCtx.closePath()
    outCtx.clip()
  }

  // Render rotated source onto an intermediate canvas so crop coordinates map 1:1
  const { w: rotW, h: rotH } = getRotatedDimensions()
  const tmpCanvas = document.createElement("canvas")
  tmpCanvas.width = rotW
  tmpCanvas.height = rotH
  const tmpCtx = tmpCanvas.getContext("2d")
  if (!tmpCtx) return

  tmpCtx.translate(rotW / 2, rotH / 2)
  tmpCtx.rotate((rotation.value * Math.PI) / 180)
  tmpCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2)

  outCtx.drawImage(tmpCanvas, relX, relY, relW, relH, 0, 0, outW, outH)

  const dataUrl = outCanvas.toDataURL(config.value.format, config.value.quality)
  emit("apply", {
    x: Math.round(relX),
    y: Math.round(relY),
    width: Math.round(relW),
    height: Math.round(relH),
    outWidth: outW,
    outHeight: outH,
    dataUrl,
  })
}

async function loadImage() {
  if (!props.src) return
  const img = new Image()
  img.crossOrigin = "anonymous"
  img.onload = () => {
    imgRef.value = img
    initLayout(true)
    emit("ready")
  }
  img.src = props.src
}

watch(
  () => props.src,
  () => {
    rotation.value = 0
    loadImage()
  },
)

watch(
  () => config.value.aspect,
  (val) => {
    if (config.value.shape === "round") return
    activeAspect.value = parseAspectRatio(val)
    applyAspect()
  },
)

onMounted(() => {
  if (canvasRef.value) {
    ctx = canvasRef.value.getContext("2d")
  }
  if (containerRef.value && typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => initLayout(false))
    resizeObserver.observe(containerRef.value)
  }
  loadImage()
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
})

defineExpose({
  apply,
  reset,
  rotateLeft,
  rotateRight,
  zoomIn: () => zoomBy(1.15),
  zoomOut: () => zoomBy(0.85),
})
</script>

<template>
  <div class="q-cropper">
    <div v-if="config.presets.length > 0 && config.shape !== 'round'" class="q-cropper-presets">
      <UButton
        v-for="preset in config.presets"
        :key="preset.label"
        :label="preset.label"
        size="xs"
        :color="activeAspect === parseAspectRatio(preset.value) ? 'primary' : 'neutral'"
        :variant="activeAspect === parseAspectRatio(preset.value) ? 'solid' : 'outline'"
        @click="setAspect(preset.value)"
      />
    </div>

    <div ref="containerRef" class="q-cropper-stage">
      <canvas
        ref="canvasRef"
        class="q-cropper-canvas"
        :style="{ cursor: hoverCursor }"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @wheel="onWheel"
      />
    </div>

    <div v-if="!hideActions" class="q-cropper-actions">
      <div class="q-cropper-tools">
        <UButton
          icon="i-lucide-rotate-ccw"
          label="90°"
          size="xs"
          color="neutral"
          variant="outline"
          title="Rotate Left"
          @click="rotateLeft"
        />
        <UButton
          icon="i-lucide-rotate-cw"
          label="90°"
          size="xs"
          color="neutral"
          variant="outline"
          title="Rotate Right"
          @click="rotateRight"
        />
        <UButton label="Reset" size="xs" color="neutral" variant="ghost" @click="reset" />
      </div>
      <div class="q-cropper-tools">
        <UButton label="Cancel" size="xs" color="neutral" variant="ghost" @click="emit('cancel')" />
        <UButton
          icon="i-lucide-check"
          label="Apply Crop"
          size="xs"
          color="primary"
          variant="solid"
          @click="apply"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.q-cropper {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 280px;
  gap: 0.75rem;
}
.q-cropper-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
}
.q-cropper-preset-btn {
  padding: 0.25rem 0.625rem;
  font-size: 0.75rem;
  border-radius: 0.375rem;
  border: 1px solid var(--ui-border, #cbd5e1);
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.q-cropper-preset-btn.is-active {
  border-color: var(--ui-primary, #3b82f6);
  background: color-mix(in srgb, var(--ui-primary, #3b82f6) 14%, transparent);
  color: var(--ui-primary, #3b82f6);
}
.q-cropper-stage {
  position: relative;
  flex: 1;
  min-height: 240px;
  background: #0f172a;
  border-radius: 0.5rem;
  overflow: hidden;
}
.q-cropper-canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
}
.q-cropper-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.q-cropper-tools {
  display: flex;
  gap: 0.5rem;
}
.q-cropper-btn {
  padding: 0.4375rem 0.875rem;
  border-radius: 0.5rem;
  border: 1px solid var(--ui-border, #cbd5e1);
  background: var(--ui-bg, transparent);
  color: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
}
.q-cropper-btn-primary {
  border-color: var(--ui-primary, #3b82f6);
  background: var(--ui-primary, #3b82f6);
  color: #ffffff;
}
</style>
