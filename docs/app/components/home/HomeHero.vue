<script setup lang="ts">
const copied = ref(false)
const installCmd = "vp add nuxtflare"

function copy(cmd: string) {
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    navigator.clipboard.writeText(cmd)
    copied.value = true
    setTimeout(() => (copied.value = false), 2000)
  }
}
</script>

<template>
  <UContainer>
    <UPageHero
      orientation="horizontal"
      :ui="{
        title: 'text-4xl sm:text-5xl lg:text-6xl',
        description: 'mt-4 max-w-xl text-base leading-relaxed text-toned sm:text-lg',
      }"
    >
      <template #headline>
        <NuxtLink
          to="https://www.linkedin.com/in/mrkaashee/"
          target="_blank"
          rel="noopener noreferrer"
          class="group inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary transition-colors hover:border-primary/60 hover:bg-primary/15"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-success" />
          <span>Nuxt 5 &amp; Cloudflare Migrations · Hire us</span>
          <UIcon
            name="i-lucide-arrow-right"
            class="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
          />
        </NuxtLink>
      </template>

      <template #title>
        Full-Stack Edge
        <span
          class="block bg-linear-to-r from-primary via-warning to-primary/80 bg-clip-text text-transparent"
        >
          for Nuxt.
        </span>
      </template>

      <template #description>
        D1, Auth, R2, KV, Realtime, Email, and AI Agents — wired directly into your own Cloudflare
        account with zero external SaaS lock-in.
      </template>

      <template #links>
        <UButton
          label="Get Started"
          to="/docs/getting-started"
          size="xl"
          color="primary"
          class="px-6 font-semibold shadow-lg shadow-primary/20"
          icon="i-lucide-book-open"
        />

        <div
          class="flex items-center rounded-xl border border-default bg-elevated/90 px-3.5 py-2.5 font-mono text-xs text-default shadow-xs"
        >
          <span class="mr-2 font-bold text-primary select-none">$</span>
          <span>{{ installCmd }}</span>
          <button
            @click="copy(installCmd)"
            class="ml-3 flex cursor-pointer items-center gap-1 rounded-md bg-accented/80 px-1.5 py-1 text-muted transition-colors hover:bg-accented hover:text-highlighted"
            title="Copy command"
          >
            <UIcon
              :name="copied ? 'i-lucide-check' : 'i-lucide-copy'"
              class="h-3.5 w-3.5"
              :class="copied ? 'text-success' : ''"
            />
            <span class="text-[10px]">{{ copied ? "Copied" : "Copy" }}</span>
          </button>
        </div>
      </template>

      <slot />
    </UPageHero>
  </UContainer>
</template>
