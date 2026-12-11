<script setup lang="ts">
const { data: page } = await useAsyncData(
  "home",
  () => queryCollection("content").path("/").first(),
  {
    pick: ["title", "description", "body"],
  },
)

useSeoMeta({
  title: page.value?.title ?? "NuxtFlare — The Full-Stack Edge Platform for Nuxt",
  description:
    page.value?.description ??
    "Auth, Realtime, AI Agents, Email, and all Cloudflare primitives on your own account.",
})
</script>

<template>
  <UMain>
    <ContentRenderer v-if="page" :value="page" />
  </UMain>
</template>
