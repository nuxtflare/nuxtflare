<script setup lang="ts">
const route = useRoute()
const slug = computed(() => {
  const parts = route.params.slug
  return Array.isArray(parts) ? parts[parts.length - 1] : parts
})

useSeoMeta({
  title: computed(() => (slug.value ? `${slug.value} Theme — NuxtFlare` : "Themes — NuxtFlare")),
  description:
    "Curated design systems and accessible UI components built for modern Nuxt apps on NuxtFlare.",
  ogTitle: computed(() => (slug.value ? `${slug.value} Theme — NuxtFlare` : "Themes — NuxtFlare")),
  ogDescription:
    "Curated design systems and accessible UI components built for modern Nuxt apps on NuxtFlare.",
})
</script>

<template>
  <AppComingSoon
    badge="In the Works"
    title="Theme Preview"
    description="Crafted design systems, accessible color palettes, and edge-native UI components tailored for modern Nuxt apps."
    icon="i-lucide-palette"
  />
</template>
