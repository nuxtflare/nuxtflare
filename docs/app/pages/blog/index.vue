<script setup lang="ts">
const [{ data: page }, { data: posts }] = await Promise.all([
  useAsyncData("blog-index", () => queryCollection("blogIndex").first()),
  useAsyncData("blog-posts", () => queryCollection("blog").order("date", "DESC").all()),
])

useSeoMeta({
  title: computed(() => page.value?.title ?? "Blog — NuxtFlare"),
  description: computed(
    () =>
      page.value?.description ??
      "Release notes, architecture deep dives, and updates from the NuxtFlare team.",
  ),
})
</script>

<template>
  <UMain>
    <UContainer class="py-12 lg:py-16">
      <UPageHeader
        :title="page?.title ?? 'Blog'"
        :description="
          page?.description ??
          'Release notes, architecture deep dives, and updates from the NuxtFlare team.'
        "
      />

      <UBlogPosts class="mt-10">
        <UBlogPost
          v-for="post in posts"
          :key="post.path"
          :to="post.path"
          :title="post.title"
          :description="post.description"
          :image="post.image"
          :date="post.date"
          :badge="post.badge"
          :authors="post.authors"
        />
      </UBlogPosts>
    </UContainer>
  </UMain>
</template>
