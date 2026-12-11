<script setup lang="ts">
const route = useRoute()
const slug = computed(() => {
  const parts = route.params.slug
  return Array.isArray(parts) ? parts[parts.length - 1] : parts
})

useSeoMeta({
  title: computed(() =>
    slug.value ? `${slug.value} Template — NuxtFlare` : "Starter Templates — NuxtFlare",
  ),
  description:
    "Production-ready boilerplates and starter templates built with NuxtFlare on Cloudflare Workers.",
  ogTitle: computed(() =>
    slug.value ? `${slug.value} Template — NuxtFlare` : "Starter Templates — NuxtFlare",
  ),
  ogDescription:
    "Production-ready boilerplates and starter templates built with NuxtFlare on Cloudflare Workers.",
})
</script>

<template>
  <AppComingSoon
    badge="In the Works"
    title="Template Preview"
    description="Full-stack starters for SaaS, multi-tenant portals, AI agents, and content platforms running on Cloudflare Workers."
    icon="i-lucide-layout-template"
  />
</template>
