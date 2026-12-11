<script setup lang="ts">
const route = useRoute()

const { data: page } = await useAsyncData(route.path, () =>
  queryCollection("content").path(route.path).select("title", "description", "body").first(),
)

if (!page.value) {
  throw createError({ statusCode: 404, statusMessage: "Page not found", fatal: true })
}

useSeoMeta({
  title: computed(() => (page.value?.title ? `${page.value.title} — NuxtFlare` : "NuxtFlare")),
  description: computed(() => page.value?.description ?? undefined),
})
</script>

<template>
  <UMain>
    <UContainer class="py-12">
      <UPage v-if="page">
        <UPageHeader :title="page.title" :description="page.description" />

        <UPageBody prose class="prose-pre:!bg-elevated/60 pb-0 text-toned">
          <ContentRenderer v-if="page.body" :value="page" />
        </UPageBody>

        <template v-if="page.body?.toc?.links?.length" #right>
          <UContentToc
            title="On this page"
            :links="page.body?.toc?.links"
            highlight
            highlight-variant="circuit"
          />
        </template>
      </UPage>
    </UContainer>
  </UMain>
</template>
