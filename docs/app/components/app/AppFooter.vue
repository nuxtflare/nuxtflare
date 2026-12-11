<script setup lang="ts">
const email = ref("")

const columns = [
  {
    label: "Product",
    children: [
      { label: "Docs", to: "/docs/getting-started" },
      { label: "Primitives", to: "/docs/primitives" },
      { label: "Features", to: "/docs/features" },
      { label: "Blog", to: "/blog" },
    ],
  },
  {
    label: "Resources",
    children: [
      { label: "Getting Started", to: "/docs/getting-started" },
      { label: "Migration", to: "/docs/getting-started/migration" },
      {
        label: "Migration & Consulting",
        to: "https://www.linkedin.com/in/mrkaashee/",
        target: "_blank",
      },
    ],
  },
  {
    label: "Community",
    children: [
      {
        label: "GitHub",
        to: "https://github.com/nuxtflare/nuxtflare",
        target: "_blank",
        icon: "i-lucide-github",
      },
      {
        label: "X / Twitter",
        to: "https://x.com/flare",
        target: "_blank",
        icon: "i-simple-icons-x",
      },
    ],
  },
]
</script>

<template>
  <UFooter>
    <template #top>
      <UContainer>
        <UFooterColumns :columns="columns">
          <template #left>
            <NuxtLink to="/" class="group mb-4 flex items-center gap-2.5">
              <UColorModeImage
                light="/logo-light.svg"
                dark="/logo.svg"
                alt="NuxtFlare"
                class="h-7 w-7 transition-transform group-hover:scale-105"
              />
              <span class="text-lg font-bold text-highlighted"> NuxtFlare </span>
            </NuxtLink>
            <p class="text-sm text-muted">Edge-native backend framework for Nuxt on Cloudflare.</p>
          </template>

          <template #right>
            <UFormField name="email" label="Subscribe to our newsletter" size="lg">
              <UInput v-model="email" type="email" placeholder="Enter your email" class="w-full">
                <template #trailing>
                  <UButton type="submit" size="xs" color="neutral" label="Subscribe" />
                </template>
              </UInput>
            </UFormField>
          </template>
        </UFooterColumns>
      </UContainer>
    </template>

    <template #left>
      <span class="text-sm text-muted">
        © 2026 NuxtFlare. Published under
        <ULink
          to="https://opensource.org/licenses/MIT"
          target="_blank"
          class="hover:text-primary underline underline-offset-4 transition-colors"
        >
          MIT License
        </ULink>
      </span>
    </template>

    <template #right>
      <div class="flex items-center gap-1">
        <UButton
          to="https://github.com/nuxtflare/nuxtflare"
          target="_blank"
          color="neutral"
          variant="ghost"
          icon="i-lucide-github"
          aria-label="NuxtFlare on GitHub"
          size="sm"
        />
        <UColorModeButton size="sm" />
      </div>
    </template>
  </UFooter>
</template>
