<script setup lang="ts">
const route = useRoute()
const runtimeConfig = useRuntimeConfig()
const flareVersion = computed(() => runtimeConfig.public.flareVersion as string | undefined)

const navItems = computed(() => [
  {
    label: "Docs",
    to: "/docs/getting-started",
    active:
      route.path.startsWith("/docs") &&
      !route.path.startsWith("/docs/primitives") &&
      !route.path.startsWith("/docs/features"),
  },
  {
    label: "Primitives",
    to: "/docs/primitives",
    active: route.path.startsWith("/docs/primitives"),
  },
  {
    label: "Features",
    to: "/docs/features/auth",
    active: route.path.startsWith("/docs/features"),
  },
  {
    label: "Templates",
    to: "/templates",
  },
  {
    label: "Blog",
    to: "/blog",
  },
])
</script>

<template>
  <UHeader>
    <template #left>
      <div class="flex items-center gap-2">
        <NuxtLink to="/" class="group flex items-center gap-2.5">
          <UColorModeImage
            light="/logo-light.svg"
            dark="/logo.svg"
            alt="NuxtFlare"
            class="h-8 w-8 transition-transform group-hover:scale-105"
          />
          <span class="text-xl font-bold text-highlighted"> NuxtFlare </span>
          <UBadge v-if="flareVersion" :label="`v${flareVersion}`" variant="subtle" />
        </NuxtLink>
      </div>
    </template>

    <UNavigationMenu :items="navItems" />

    <template #right>
      <div class="flex items-center gap-2 sm:gap-3">
        <UContentSearchButton />
        <UButton
          to="https://github.com/nuxtflare/nuxtflare"
          target="_blank"
          color="neutral"
          variant="ghost"
          icon="i-lucide-github"
          aria-label="GitHub Repository"
        />
        <UColorModeButton />
      </div>
    </template>
  </UHeader>
</template>
