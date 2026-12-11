<script setup lang="ts">
defineProps<{
  badge?: string
  title: string
  description?: string
  icon?: string
}>()
</script>

<template>
  <UMain>
    <UContainer class="py-24 sm:py-32">
      <div class="mx-auto max-w-2xl text-center">
        <!-- Floating Accent Pill -->
        <UBadge
          color="primary"
          variant="subtle"
          size="md"
          class="mb-6 rounded-full px-3.5 py-1 text-xs font-semibold tracking-wide uppercase"
        >
          <UIcon name="i-lucide-sparkles" class="mr-1.5 h-3.5 w-3.5 text-primary-500" />
          {{ badge || "In the Works" }}
        </UBadge>

        <!-- Main Title -->
        <h1 class="text-4xl font-extrabold tracking-tight sm:text-5xl lg:text-6xl text-highlighted">
          {{ title }}
        </h1>

        <!-- Subtitle sentence -->
        <p class="mt-6 text-lg leading-relaxed text-toned sm:text-xl">
          {{
            description ||
            "We're crafting production-ready resources to accelerate your development. Check back soon."
          }}
        </p>

        <!-- Visual placeholder / preview card -->
        <div
          class="relative mt-12 overflow-hidden rounded-2xl border border-dashed border-default bg-muted/50 p-10 backdrop-blur-sm"
        >
          <div class="flex flex-col items-center justify-center space-y-4">
            <div
              class="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary-500/10 text-primary-500 shadow-inner"
            >
              <UIcon :name="icon || 'i-lucide-layers'" class="h-8 w-8" />
            </div>
            <div class="space-y-1">
              <h3 class="text-base font-semibold text-highlighted">Under Active Construction</h3>
              <p class="text-sm text-muted">
                Follow updates on GitHub or join our community discussions.
              </p>
            </div>
            <div class="pt-2">
              <UButton
                to="https://github.com/nuxtflare/nuxtflare"
                target="_blank"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-lucide-github"
              >
                Follow on GitHub
              </UButton>
            </div>
          </div>
        </div>
      </div>
    </UContainer>
  </UMain>
</template>
