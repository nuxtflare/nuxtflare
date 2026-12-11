import { defineNuxtPlugin, useState } from "nuxt/app"
import { createFatePlugin, createClient, createHTTPTransport } from "vue-fate"

export default defineNuxtPlugin((nuxtApp) => {
  const fateState = useState<any>("fate-state", () => null)

  const transport = createHTTPTransport({
    url: "/fate",
    fetch: $fetch.raw as any,
  })

  const client = (createClient as any)({
    transport,
    roots: {} as any,
    types: {} as any,
  })

  // SSR dehydration / client hydration for zero-waterfall state transfer
  if (import.meta.server) {
    nuxtApp.hook("app:rendered", () => {
      fateState.value = client.dehydrate()
    })
  } else if (fateState.value) {
    client.hydrate(fateState.value, { merge: "preserve-existing" })
  }

  nuxtApp.vueApp.use(createFatePlugin(client) as any)

  return {
    provide: {
      fate: client,
    },
  }
})
