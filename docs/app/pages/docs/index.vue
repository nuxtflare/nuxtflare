<script setup lang="ts">
useSeoMeta({
  title: "Documentation — NuxtFlare",
  description: "Comprehensive documentation, guides, and edge API references for NuxtFlare.",
})

onMounted(() => {
  navigateTo("/docs/getting-started", { replace: true })
})
</script>

<template>
  <div class="flex min-h-[50vh] items-center justify-center">
    <meta http-equiv="refresh" content="0; url=/docs/getting-started" />
    <p class="text-sm text-muted">
      Redirecting to
      <NuxtLink to="/docs/getting-started" class="text-primary underline">
        Getting Started
      </NuxtLink>
      ...
    </p>
  </div>
</template>
