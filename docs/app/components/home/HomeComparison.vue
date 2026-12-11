<script setup lang="ts">
const traditionalCosts = [
  { item: "Auth (Clerk / Auth0)", cost: "$25 / mo" },
  { item: "Serverless DB (Neon / PlanetScale)", cost: "$25 / mo" },
  { item: "Redis Cache (Upstash)", cost: "$20 / mo" },
  { item: "Object Storage (AWS S3)", cost: "$15 / mo" },
  { item: "Realtime WebSockets (Pusher / Ably)", cost: "$49 / mo" },
]
</script>

<template>
  <section class="border-b border-default/80 bg-muted/40 py-14 lg:py-20">
    <div class="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
      <div class="mx-auto max-w-2xl text-center">
        <h2 class="text-3xl font-extrabold tracking-tight sm:text-4xl">Stop Paying the SaaS Tax</h2>
        <p class="mt-3 text-base text-muted">
          Replace 5+ external subscriptions with native Cloudflare primitives on one bill.
        </p>
      </div>

      <div class="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <!-- Traditional SaaS -->
        <div
          class="flex flex-col justify-between rounded-2xl border border-error/30 bg-default p-6"
        >
          <div>
            <div class="mb-4 flex items-center justify-between">
              <h3 class="text-lg font-bold text-highlighted">Traditional SaaS Stack</h3>
              <span class="rounded-full bg-error/10 px-3 py-1 text-xs font-bold text-error">
                ~$134+ / mo
              </span>
            </div>

            <div class="divide-y divide-default text-xs">
              <div
                v-for="t in traditionalCosts"
                :key="t.item"
                class="flex items-center justify-between py-2.5"
              >
                <span class="font-medium text-toned">{{ t.item }}</span>
                <span class="font-mono font-semibold text-error">{{ t.cost }}</span>
              </div>
            </div>
          </div>

          <p class="mt-4 rounded-xl bg-error/10 px-3.5 py-2.5 text-xs text-toned">
            5 separate API keys, dashboards, and surprise usage overages.
          </p>
        </div>

        <!-- NuxtFlare on Cloudflare -->
        <div
          class="flex flex-col justify-between rounded-2xl border-2 border-primary bg-default p-6 shadow-xl shadow-primary/10"
        >
          <div>
            <div class="mb-4 flex items-center justify-between">
              <div class="flex items-center gap-2">
                <h3 class="text-lg font-bold text-highlighted">NuxtFlare on Cloudflare</h3>
                <UBadge color="primary" variant="solid" size="xs">All-in-One</UBadge>
              </div>
              <span
                class="rounded-full bg-success/10 px-3 py-1 text-xs font-extrabold text-success"
              >
                $0 – $5 / mo
              </span>
            </div>

            <div class="divide-y divide-default text-xs">
              <div class="flex items-center justify-between py-2.5">
                <span class="font-medium text-toned">D1 SQL + Drizzle + Migrations</span>
                <span class="font-mono font-semibold text-success">Included</span>
              </div>
              <div class="flex items-center justify-between py-2.5">
                <span class="font-medium text-toned">Auth, Passkeys, OAuth &amp; 2FA</span>
                <span class="font-mono font-semibold text-success">Included</span>
              </div>
              <div class="flex items-center justify-between py-2.5">
                <span class="font-medium text-toned">R2 Storage ($0 Egress) + KV Cache</span>
                <span class="font-mono font-semibold text-success">Included</span>
              </div>
              <div class="flex items-center justify-between py-2.5">
                <span class="font-medium text-toned">Realtime Durable Objects + AI Agents</span>
                <span class="font-mono font-semibold text-success">Included</span>
              </div>
              <div class="flex items-center justify-between py-2.5">
                <span class="font-medium text-toned">Edge Email, Queues &amp; Custom Domains</span>
                <span class="font-mono font-semibold text-success">Included</span>
              </div>
            </div>
          </div>

          <p class="mt-4 rounded-xl bg-success/10 px-3.5 py-2.5 text-xs text-toned">
            100% open-source, running on your own Cloudflare account.
          </p>
        </div>
      </div>
    </div>
  </section>
</template>
