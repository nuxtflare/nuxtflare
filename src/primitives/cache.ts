import { addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { resolveBindingName, setDefaultBinding } from "../utils/bindings"

export async function setupCache(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  _logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (options.cache) {
    const cacheBinding = typeof options.cache === "object" ? options.cache.binding : undefined
    setDefaultBinding(nuxt, "cache", resolveBindingName("cache", cacheBinding))
  }

  // ── Auto-imports ──────────────────────────────────────────────────────────
  if (options.cache) {
    addServerImports([
      {
        name: "useCacheStorage",
        from: resolver.resolve("./runtime/server/utils/cache"),
      },
      {
        name: "purgeCache",
        from: resolver.resolve("./runtime/server/utils/cache"),
      },
      {
        name: "purgeCacheTag",
        from: resolver.resolve("./runtime/server/utils/cache"),
      },
      {
        name: "defineCachedFunction",
        from: resolver.resolve("./runtime/server/utils/cache"),
      },
      {
        name: "rememberCache",
        from: resolver.resolve("./runtime/server/utils/cache"),
      },
      {
        name: "getCacheItem",
        from: resolver.resolve("./runtime/server/utils/cache"),
      },
      {
        name: "setCacheItem",
        from: resolver.resolve("./runtime/server/utils/cache"),
      },
      {
        name: "removeCacheItem",
        from: resolver.resolve("./runtime/server/utils/cache"),
      },
      {
        name: "hasCacheItem",
        from: resolver.resolve("./runtime/server/utils/cache"),
      },
      {
        name: "useEdgeCache",
        from: resolver.resolve("./runtime/cache"),
      },
      {
        name: "revalidate",
        from: resolver.resolve("./runtime/cache"),
      },
      {
        name: "revalidatePath",
        from: resolver.resolve("./runtime/cache"),
      },
      {
        name: "revalidateTag",
        from: resolver.resolve("./runtime/cache"),
      },
      {
        name: "setCacheTags",
        from: resolver.resolve("./runtime/cache"),
      },
      {
        name: "tagCache",
        from: resolver.resolve("./runtime/cache"),
      },
    ])
  }
}
