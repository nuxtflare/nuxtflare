import { existsSync } from "node:fs"

import { addTemplate, addPlugin, addServerImports, addImports, addImportsDir } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"
import { resolve } from "pathe"

import { resolvePkgDir } from "../core/aliases"
import type { FlareOptions } from "../types"
import { ensurePackage } from "../utils/pkg"

export async function setupFate(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  // ── Fate Relay-Style Data Fetching ────────────────────────────────────────
  // Require explicit `fate: true` (or `fate: { ... }`) in nuxt.config.ts so
  // packages are not auto-installed and `/fate` is not mounted silently from file detection.
  const fateViewsDir =
    (typeof options.fate === "object" ? (options.fate as any).viewsDir : undefined) ?? "server/fate"
  const hasFateViews =
    existsSync(resolve(nuxt.options.rootDir, fateViewsDir, "views.ts")) ||
    existsSync(resolve(nuxt.options.rootDir, fateViewsDir, "views.js"))

  if (!options.fate) {
    if (hasFateViews) {
      logger.info(
        `[flare] Detected ${fateViewsDir}/views.ts — set \`fate: true\` in nuxt.config.ts to enable Fate.`,
      )
    }
    return
  }

  if (options.fate) {
    const fateOptions = typeof options.fate === "object" ? options.fate : {}
    const fateEndpoint = (fateOptions as any).endpoint ?? "/fate"
    const requireAuth = (fateOptions as any).auth !== false

    nuxt.options.runtimeConfig.flareFateAuth = requireAuth

    // 1. Auto-install @nkzw/fate and vue-fate if not present
    await ensurePackage("@nkzw/fate", {
      cwd: nuxt.options.rootDir,
      purpose: "Fate Relay-style data fetching",
    })
    await ensurePackage("vue-fate", {
      cwd: nuxt.options.rootDir,
      purpose: "Fate Relay-style data fetching",
    })

    // 2. Alias both packages through flare's node_modules (cross-drive safe)
    try {
      const fateDir = resolvePkgDir("@nkzw/fate")
      nuxt.options.alias["@nkzw/fate"] = fateDir
      nuxt.options.alias["@nkzw/fate/"] = `${fateDir}/`
      nuxt.options.alias["@nkzw/fate/server"] = resolve(fateDir, "server.js")
    } catch {}
    try {
      const vueFateDir = resolvePkgDir("vue-fate")
      nuxt.options.alias["vue-fate"] = vueFateDir
      nuxt.options.alias["vue-fate/"] = `${vueFateDir}/`
    } catch {}

    // 3. Virtual template: #flare/fate/views → user's server/fate/views.ts
    const userFateViewsPath = resolve(nuxt.options.rootDir, fateViewsDir, "views")
    addTemplate({
      filename: "nuxtflare/fate/views.mjs",
      getContents: () => `export { default as fateViews } from '${userFateViewsPath}'\n`,
      write: true,
    })
    nuxt.options.alias["#flare/fate/views"] = resolve(
      nuxt.options.buildDir,
      "nuxtflare/fate/views.mjs",
    )

    // 4. Auto-add the Fate client plugin (SSR hydration + Vue plugin)
    addPlugin(resolver.resolve("./runtime/app/plugins/fate"))

    // 6. Auto-import Fate server helpers and client composables
    addServerImports([{ name: "defineFateViews", from: "nuxtflare/fate" }])

    addImports([
      { name: "defineFateView", from: "nuxtflare/fate" },
      { name: "useRequest", from: "vue-fate" },
      { name: "useListView", from: "vue-fate" },
      { name: "useView", from: "vue-fate" },
      { name: "useFateClient", from: "vue-fate" },
    ])

    // 7. Auto-import app/fate/ dir (like app/composables/) so view selectors
    //    defined there are available in components without manual imports
    const appFateDir = resolve(nuxt.options.srcDir, "fate")
    nuxt.hook("builder:watch", () => {}) // ensure watcher is active
    addImportsDir(appFateDir)

    logger.info(
      `[flare] Fate enabled — handler at ${fateEndpoint}, views from ${fateViewsDir}/views.ts`,
    )
  }
}
