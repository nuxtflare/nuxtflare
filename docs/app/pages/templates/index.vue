<script setup lang="ts">
const page = {
  title: "Templates — NuxtFlare",
  description:
    "Production-ready starters and boilerplates built with NuxtFlare on Cloudflare Workers.",
  hero: {
    badge: "Templates",
    title: "Start fast, ship faster",
    description:
      "Official boilerplates and starters running on Cloudflare Workers with zero configuration.",
  },
  items: [
    {
      title: "Starter",
      slug: "starter",
      description:
        "Official minimal starter for Nuxt 5 on Cloudflare Workers. Preconfigured with Nuxt UI and Vite+ for instant development.",
      icon: "i-lucide-layout-template",
      tags: ["Official", "Minimal"],
      features: [
        { title: "Nuxt 5", icon: "i-lucide-box" },
        { title: "Nuxt UI", icon: "i-lucide-layout" },
        { title: "Vite+ (vp / vpr)", icon: "i-lucide-zap" },
        { title: "Tailwind CSS", icon: "i-lucide-palette" },
      ],
      actions: [
        {
          label: "Preview",
          to: "https://starter.nuxtflare.workers.dev/",
          target: "_blank",
          icon: "i-lucide-eye",
          color: "neutral" as const,
          variant: "subtle" as const,
        },
        {
          label: "Use Template",
          to: "https://github.com/nuxtflare/starter",
          target: "_blank",
          icon: "i-lucide-github",
          color: "neutral" as const,
          variant: "solid" as const,
        },
      ],
    },
    {
      title: "Links",
      slug: "links",
      description:
        "Edge link-in-bio and link management template with full CRUD, click tracking, and instant KV reads. Powered by Cloudflare KV and Nuxt 5.",
      icon: "i-lucide-link-2",
      tags: ["Official", "Cloudflare KV"],
      features: [
        { title: "Nuxt 5", icon: "i-lucide-box" },
        { title: "Nuxt UI", icon: "i-lucide-layout" },
        { title: "Cloudflare KV", icon: "i-lucide-zap" },
        { title: "Click Tracking", icon: "i-lucide-mouse-pointer-click" },
        { title: "Bio Preview", icon: "i-lucide-smartphone" },
      ],
      actions: [
        {
          label: "Use Template",
          to: "https://github.com/nuxtflare/links",
          target: "_blank",
          icon: "i-lucide-github",
          color: "neutral" as const,
          variant: "solid" as const,
        },
      ],
    },
    {
      title: "Feed",
      slug: "feed",
      description:
        "Edge developer news feed with per-category caching, Stale-While-Revalidate, semantic tag invalidation, and a live cache inspector. Powered by Cloudflare Cache and KV.",
      icon: "i-lucide-rss",
      tags: ["Official", "Cloudflare Cache"],
      features: [
        { title: "Nuxt 5", icon: "i-lucide-box" },
        { title: "Nuxt UI", icon: "i-lucide-layout" },
        { title: "Edge Cache", icon: "i-lucide-zap" },
        { title: "SWR", icon: "i-lucide-refresh-cw" },
        { title: "Tag Invalidation", icon: "i-lucide-tag" },
      ],
      actions: [
        {
          label: "Use Template",
          to: "https://github.com/nuxtflare/feed",
          target: "_blank",
          icon: "i-lucide-github",
          color: "neutral" as const,
          variant: "solid" as const,
        },
      ],
    },
    {
      title: "Gallery",
      slug: "gallery",
      description:
        "Edge image gallery template with upload, delete, and instant R2 reads. Powered by Cloudflare R2 and Nuxt 5.",
      icon: "i-lucide-image",
      tags: ["Official", "Cloudflare R2"],
      features: [
        { title: "Nuxt 5", icon: "i-lucide-box" },
        { title: "Nuxt UI", icon: "i-lucide-layout" },
        { title: "Cloudflare R2", icon: "i-lucide-hard-drive" },
        { title: "Image Upload", icon: "i-lucide-upload" },
        { title: "CRUD", icon: "i-lucide-table-2" },
      ],
      actions: [
        {
          label: "Use Template",
          to: "https://github.com/nuxtflare/gallery",
          target: "_blank",
          icon: "i-lucide-github",
          color: "neutral" as const,
          variant: "solid" as const,
        },
      ],
    },
  ],
}

useSeoMeta({
  title: page.title,
  description: page.description,
  ogTitle: page.title,
  ogDescription: page.description,
})
</script>

<template>
  <UMain>
    <UContainer>
      <!-- Hero -->
      <div class="mx-auto max-w-2xl py-16 text-center lg:py-20">
        <UBadge v-if="page.hero?.badge" color="primary" variant="subtle" size="sm" class="mb-4">
          {{ page.hero.badge }}
        </UBadge>
        <h1 class="text-highlighted text-4xl font-extrabold tracking-tight sm:text-5xl">
          {{ page.hero?.title }}
        </h1>
        <p class="text-muted mt-4 text-lg">
          {{ page.hero?.description }}
        </p>
      </div>

      <!-- Templates Grid -->
      <div class="mx-auto grid max-w-5xl grid-cols-1 gap-6 pb-24 md:grid-cols-2">
        <UCard
          v-for="tmpl in page.items"
          :key="tmpl.slug"
          as="article"
          class="flex flex-col justify-between"
        >
          <!-- Top Row: Icon + Meta -->
          <div class="flex items-start gap-4">
            <div
              class="bg-primary/10 text-primary flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
            >
              <UIcon :name="tmpl.icon" class="h-6 w-6" />
            </div>

            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <h2 class="text-highlighted text-xl font-bold tracking-tight">
                  {{ tmpl.title }}
                </h2>
                <UBadge
                  v-for="tag in tmpl.tags"
                  :key="tag"
                  :label="tag"
                  color="primary"
                  variant="soft"
                  size="xs"
                />
              </div>

              <p class="text-muted mt-2 text-sm leading-relaxed">
                {{ tmpl.description }}
              </p>
            </div>
          </div>

          <!-- Feature Pills -->
          <div class="mt-6 flex flex-wrap gap-2">
            <div
              v-for="feature in tmpl.features"
              :key="feature.title"
              class="border-default bg-muted text-toned inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium"
            >
              <UIcon :name="feature.icon" class="text-primary h-3.5 w-3.5" />
              <span>{{ feature.title }}</span>
            </div>
          </div>

          <!-- Actions -->
          <template #footer>
            <div v-if="tmpl.actions?.length" class="flex items-center gap-3 justify-end">
              <UButton
                v-for="action in tmpl.actions"
                :key="action.label"
                :label="action.label"
                :to="action.to"
                :target="action.target || '_blank'"
                :icon="action.icon"
                :color="action.color || 'neutral'"
                :variant="action.variant || 'solid'"
              />
            </div>
          </template>
        </UCard>
      </div>
    </UContainer>
  </UMain>
</template>
