<script setup lang="ts">
const route = useRoute()

const [{ data: post }, { data: surround }] = await Promise.all([
  useAsyncData(`blog-${route.path}`, () => queryCollection("blog").path(route.path).first()),
  useAsyncData(`blog-surround-${route.path}`, () =>
    queryCollectionItemSurroundings("blog", route.path, {
      fields: ["description"],
    }),
  ),
])

if (!post.value) {
  throw createError({ statusCode: 404, statusMessage: "Post not found", fatal: true })
}

useSeoMeta({
  title: computed(() =>
    post.value?.title ? `${post.value.title} — NuxtFlare Blog` : "Blog — NuxtFlare",
  ),
  description: computed(() => post.value?.description ?? undefined),
})

function formatDate(date: string) {
  return new Date(date).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  })
}
</script>

<template>
  <UMain>
    <UContainer class="py-12 lg:py-16">
      <div class="mx-auto max-w-3xl">
        <NuxtLink
          to="/blog"
          class="mb-6 inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-primary"
        >
          <UIcon name="i-lucide-arrow-left" class="h-4 w-4" />
          Back to blog
        </NuxtLink>

        <template v-if="post">
          <div class="flex items-center gap-3 text-sm text-muted">
            <UBadge
              v-if="post.badge"
              :label="post.badge.label"
              :color="post.badge.color ?? 'primary'"
              variant="subtle"
              size="sm"
            />
            <time v-if="post.date" :datetime="post.date">{{ formatDate(post.date) }}</time>
          </div>

          <h1 class="mt-4 text-3xl font-extrabold tracking-tight text-highlighted sm:text-5xl">
            {{ post.title }}
          </h1>

          <p v-if="post.description" class="mt-4 text-lg leading-relaxed text-muted">
            {{ post.description }}
          </p>

          <div
            v-if="post.authors?.length"
            class="mt-6 flex flex-wrap items-center gap-4 border-b border-default pb-6"
          >
            <UUser
              v-for="author in post.authors"
              :key="author.name"
              :name="author.name"
              :description="author.description"
              :avatar="author.avatar"
              :to="author.to"
              target="_blank"
            />
          </div>

          <img
            v-if="post.image"
            :src="post.image"
            :alt="post.title"
            class="mt-8 aspect-[1200/630] w-full rounded-xl border border-default object-cover"
          />

          <div class="prose dark:prose-invert prose-pre:!bg-elevated/60 mt-8 max-w-none">
            <ContentRenderer v-if="post.body" :value="post" />
          </div>

          <UContentSurround v-if="surround?.length" :surround="surround" class="mt-12" />
        </template>
      </div>
    </UContainer>
  </UMain>
</template>
