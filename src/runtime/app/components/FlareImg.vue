<script lang="ts" setup>
import { computed } from "vue"

import { getOptimizedImageUrl } from "../composables/storage"

/**
 * `<FlareImg>` — Renders static `public/` assets, external URLs, or optimized images stored in
 * NuxtFlare R2 blob storage. Supports named presets, on-the-fly resizing, format conversion, and
 * responsive srcset generation.
 */
const props = withDefaults(
  defineProps<{
    /**
     * Storage key or pathname (e.g. "avatars/user-1.jpg"), public path ("/logo.svg"), or absolute
     * URL.
     */
    src: string
    /** Named transformation preset configured in `flare.blob.images.presets`. */
    preset?: string
    /** Output image width in pixels. */
    width?: number | string
    /** Output image height in pixels. */
    height?: number | string
    /** Compression quality (1-100). */
    quality?: number | string
    /** Output format. */
    format?: "webp" | "avif" | "jpeg" | "png"
    /** Fit mode for resizing. */
    fit?: "cover" | "contain" | "scale-down" | "crop" | "pad"
    /** Image alternative text for accessibility. */
    alt?: string
    /** Image loading strategy. */
    loading?: "lazy" | "eager"
    /** Auto-generate responsive srcset (true) or provide a custom srcset string. */
    srcset?: boolean | string
    /** HTML sizes attribute for responsive layouts. */
    sizes?: string
  }>(),
  {
    alt: "",
    loading: "lazy",
    srcset: false,
  },
)

const resolvedSrc = computed(() => {
  if (!props.src) return ""
  if ((props.src.startsWith("http://") || props.src.startsWith("https://")) && !props.preset) {
    return props.src
  }
  // Pass through absolute public paths (e.g. /logo.svg from public/) unchanged —
  // they point to static assets served by Nuxt, not R2 blob keys.
  if (
    props.src.startsWith("/") &&
    !props.preset &&
    !props.width &&
    !props.height &&
    !props.quality &&
    !props.format &&
    !props.fit
  ) {
    return props.src
  }
  return getOptimizedImageUrl(props.src, {
    preset: props.preset,
    width: props.width ? Number(props.width) : undefined,
    height: props.height ? Number(props.height) : undefined,
    quality: props.quality ? Number(props.quality) : undefined,
    format: props.format,
    fit: props.fit,
  })
})

const resolvedSrcset = computed(() => {
  if (!props.src || !props.srcset) return undefined
  if (typeof props.srcset === "string") return props.srcset
  // Static public paths don't support srcset through blob API
  if (props.src.startsWith("/") && !props.preset) return undefined

  const numWidth = props.width ? Number(props.width) : undefined
  if (numWidth) {
    const src1x = resolvedSrc.value
    const src2x = getOptimizedImageUrl(props.src, {
      preset: props.preset,
      width: numWidth * 2,
      height: props.height ? Number(props.height) * 2 : undefined,
      quality: props.quality ? Number(props.quality) : undefined,
      format: props.format,
      fit: props.fit,
    })
    return `${src1x} 1x, ${src2x} 2x`
  }

  // Default responsive breakpoints
  return [320, 640, 960, 1280]
    .map((w) => {
      const url = getOptimizedImageUrl(props.src, {
        preset: props.preset,
        width: w,
        quality: props.quality ? Number(props.quality) : undefined,
        format: props.format,
        fit: props.fit,
      })
      return `${url} ${w}w`
    })
    .join(", ")
})
</script>

<template>
  <img
    :src="resolvedSrc"
    :srcset="resolvedSrcset"
    :sizes="sizes"
    :width="width"
    :height="height"
    :alt="alt"
    :loading="loading"
    decoding="async"
  />
</template>
