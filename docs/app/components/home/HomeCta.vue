<script setup lang="ts">
const stats = [
  { value: "300+", label: "Edge Cities" },
  { value: "<20 ms", label: "P95 TTFB" },
  { value: "0 ms", label: "Cold Starts" },
  { value: "100%", label: "Type-Safe" },
]
</script>

<template>
  <section class="relative overflow-hidden py-14 lg:py-20">
    <div class="pointer-events-none absolute inset-0">
      <div
        class="absolute top-1/2 left-1/2 h-[380px] w-[700px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-linear-to-tr from-primary/15 via-warning/10 to-transparent blur-3xl"
      />
    </div>

    <div class="relative mx-auto max-w-5xl px-4 text-center sm:px-6 lg:px-8">
      <!-- Compact Edge Stats -->
      <div
        class="mx-auto mb-12 grid max-w-3xl grid-cols-2 gap-6 rounded-2xl border border-default bg-elevated/80 px-6 py-5 sm:grid-cols-4"
      >
        <div v-for="s in stats" :key="s.label">
          <div class="font-mono text-2xl font-extrabold text-primary sm:text-3xl">
            {{ s.value }}
          </div>
          <div class="mt-0.5 text-xs font-medium text-muted">{{ s.label }}</div>
        </div>
      </div>

      <h2 class="text-3xl font-extrabold tracking-tight sm:text-4xl">
        Ready to Build on the Edge?
      </h2>

      <p class="mx-auto mt-3 max-w-xl text-base text-muted">
        Ship full-stack Nuxt 5 apps on Cloudflare in minutes — no boilerplate, no external SaaS.
      </p>

      <div class="mt-7 flex flex-wrap items-center justify-center gap-3">
        <UButton
          to="/docs/getting-started"
          size="xl"
          color="primary"
          class="px-7 font-semibold shadow-lg shadow-primary/20"
          icon="i-lucide-book-open"
        >
          Read the Docs
        </UButton>

        <UButton
          to="https://github.com/nuxtflare/nuxtflare"
          target="_blank"
          size="xl"
          color="neutral"
          variant="ghost"
          icon="i-lucide-github"
        >
          Star on GitHub
        </UButton>
      </div>
    </div>
  </section>
</template>
