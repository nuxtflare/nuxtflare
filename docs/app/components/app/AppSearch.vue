<script setup lang="ts">
const { data: navigation } = await useAsyncData("search-navigation", () =>
  queryCollectionNavigation("docs"),
)

const { data: files } = useLazyAsyncData(
  "search-files",
  () => queryCollectionSearchSections("docs"),
  { server: false },
)

const searchTerm = ref("")

const quickLinks = [
  { label: "Getting Started", to: "/docs/getting-started", icon: "i-lucide-rocket" },
  { label: "Primitives Overview", to: "/docs/primitives", icon: "i-lucide-layers" },
  { label: "Features Overview", to: "/docs/features", icon: "i-lucide-boxes" },
  { label: "Edge Database (D1)", to: "/docs/primitives/database", icon: "i-lucide-database" },
  { label: "Authentication", to: "/docs/features/auth", icon: "i-lucide-shield-check" },
  { label: "Notifications", to: "/docs/features/notifications", icon: "i-lucide-bell" },
]
</script>

<template>
  <UContentSearch
    v-model:search-term="searchTerm"
    :files="files"
    :navigation="navigation || undefined"
    :links="quickLinks"
    placeholder="Search docs, guides, and features..."
    shortcut="meta_k"
  />
</template>
