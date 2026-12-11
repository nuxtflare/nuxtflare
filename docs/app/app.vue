<script setup lang="ts">
const siteUrl = "https://nuxtflare.mrkaashee.workers.dev"

useHead({
  titleTemplate: (titleChunk) => {
    return titleChunk && !titleChunk.includes("NuxtFlare")
      ? `${titleChunk} — NuxtFlare`
      : titleChunk || "NuxtFlare — The Full-Stack Edge Platform for Nuxt"
  },
  htmlAttrs: {
    lang: "en",
  },
})

useSeoMeta({
  title: "NuxtFlare — The Full-Stack Edge Platform for Nuxt",
  description:
    "Auth, Realtime, AI Agents, Email, and all Cloudflare primitives on your own account.",
  ogTitle: "NuxtFlare — The Full-Stack Edge Platform for Nuxt",
  ogDescription:
    "Auth, Realtime, AI Agents, Email, and all Cloudflare primitives on your own account.",
  ogImage: `${siteUrl}/logo.svg`,
  ogImageWidth: 512,
  ogImageHeight: 512,
  ogSiteName: "NuxtFlare",
  ogType: "website",
})
</script>

<template>
  <UApp>
    <NuxtLoadingIndicator />
    <NuxtRouteAnnouncer />
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
    <AppSearch />
  </UApp>
</template>
