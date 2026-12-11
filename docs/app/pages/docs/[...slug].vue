<script setup lang="ts">
const route = useRoute()

definePageMeta({
  key: (route) => route.fullPath,
  middleware: [
    (to) => {
      if (to.path === "/docs" || to.path === "/docs/") {
        return navigateTo("/docs/getting-started", { redirectCode: 301 })
      }
    },
  ],
})

const { data: page } = await useAsyncData(
  () => `docs-${route.path}`,
  () => queryCollection("docs").path(route.path).select("title", "description", "body").first(),
  {
    watch: [() => route.path],
  },
)
if (!page.value) {
  throw createError({ statusCode: 404, statusMessage: "Page not found", fatal: true })
}

useSeoMeta({
  title: computed(() =>
    page.value?.title ? `${page.value.title} — NuxtFlare Docs` : "Documentation — NuxtFlare",
  ),
  description: computed(
    () =>
      page.value?.description ??
      "Explore NuxtFlare guides, API references, and full-stack edge recipes.",
  ),
  ogTitle: computed(() =>
    page.value?.title ? `${page.value.title} — NuxtFlare Docs` : "Documentation — NuxtFlare",
  ),
  ogDescription: computed(
    () =>
      page.value?.description ??
      "Explore NuxtFlare guides, API references, and full-stack edge recipes.",
  ),
})

const { data: surround } = await useAsyncData(
  () => `docs-surround-${route.path}`,
  () =>
    queryCollectionItemSurroundings("docs", route.path, {
      fields: ["description"],
    }),
  { watch: [() => route.path] },
)
</script>

<template>
  <UPage v-if="page">
    <UPageHeader
      :ui="{ wrapper: 'lg:mr-10' }"
      :title="page.title"
      :description="page.description"
    />

    <UPageBody>
      <ContentRenderer v-if="page.body" :value="page" />
      <USeparator />
      <UContentSurround :surround="surround" />
    </UPageBody>

    <template v-if="page.body?.toc" #right>
      <UContentToc
        title="On this page"
        :links="page.body?.toc?.links"
        highlight
        highlight-variant="circuit"
        class="backdrop-blur-none"
      />
    </template>
  </UPage>
</template>
