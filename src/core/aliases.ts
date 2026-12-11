import { existsSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

import { addTemplate } from "@nuxt/kit"
import type { createResolver } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"
import { resolve, dirname } from "pathe"

import type { FlareOptions } from "../types"

function findPkgRoot(entryPath: string): string {
  let cur = dirname(entryPath)
  while (cur && cur !== dirname(cur)) {
    if (existsSync(resolve(cur, "package.json"))) return cur
    cur = dirname(cur)
  }
  return dirname(entryPath)
}

export function resolvePkgDir(pkg: string, rootDir?: string): string {
  if (rootDir) {
    try {
      const rootReq = createRequire(resolve(rootDir, "package.json"))
      return findPkgRoot(rootReq.resolve(pkg))
    } catch {}
  }
  try {
    const pkgUrl = import.meta.resolve(pkg)
    return findPkgRoot(fileURLToPath(pkgUrl))
  } catch {
    const req = createRequire(import.meta.url)
    return findPkgRoot(req.resolve(pkg))
  }
}

export async function setupAliases(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
): Promise<void> {
  nuxt.options.alias["nuxtflare/runtime"] = resolver.resolve("./runtime")
  nuxt.options.alias["#flare"] = resolver.resolve("./runtime")
  nuxt.options.alias["#flare/kv"] = resolver.resolve("./runtime/kv")
  nuxt.options.alias["nuxtflare/auth"] = resolver.resolve("./runtime/auth")
  nuxt.options.alias["#flare/auth"] = resolver.resolve("./runtime/auth")
  nuxt.options.alias["nuxtflare/realtime"] = resolver.resolve("./runtime/realtime")
  nuxt.options.alias["#flare/realtime"] = resolver.resolve("./runtime/realtime")
  nuxt.options.alias["nuxtflare/realtime/server"] = resolver.resolve("./runtime/realtime-server")
  nuxt.options.alias["#flare/realtime/server"] = resolver.resolve("./runtime/realtime-server")
  nuxt.options.alias["nuxtflare/storage"] = resolver.resolve("./runtime/storage")
  nuxt.options.alias["#flare/storage"] = resolver.resolve("./runtime/storage")
  nuxt.options.alias["nuxtflare/storage/server"] = resolver.resolve("./runtime/storage-server")
  nuxt.options.alias["#flare/storage/server"] = resolver.resolve("./runtime/storage-server")
  nuxt.options.alias["nuxtflare/notifications"] = resolver.resolve(
    "./runtime/server/utils/notifications",
  )
  nuxt.options.alias["#flare/notifications"] = resolver.resolve(
    "./runtime/server/utils/notifications",
  )
  nuxt.options.alias["nuxtflare/vapid"] = resolver.resolve("./runtime/server/utils/vapid")
  nuxt.options.alias["#flare/vapid"] = resolver.resolve("./runtime/server/utils/vapid")
  nuxt.options.alias["nuxtflare/comments"] = resolver.resolve("./runtime/comments")
  nuxt.options.alias["#flare/comments"] = resolver.resolve("./runtime/comments")
  nuxt.options.alias["nuxtflare/comments/server"] = resolver.resolve("./runtime/comments-server")
  nuxt.options.alias["#flare/comments/server"] = resolver.resolve("./runtime/comments-server")

  // Direct flare/db/ alias for parity with #server and #shared
  const dbDir = resolve(nuxt.options.rootDir, "flare/db")
  nuxt.options.alias["#db"] = dbDir
  nuxt.options.alias["#db/"] = `${dbDir}/`

  nuxt.hook("nitro:config", (nitroConfig: any) => {
    nitroConfig.typescript = nitroConfig.typescript || {}
    nitroConfig.typescript.tsConfig = nitroConfig.typescript.tsConfig || {}
    nitroConfig.typescript.tsConfig.include = nitroConfig.typescript.tsConfig.include || []
    nitroConfig.typescript.tsConfig.include.push("../flare/**/*")
  })

  // Default empty agents registry fallback (overwritten when options.agents is true)
  const emptyAgentsTemplate = addTemplate({
    filename: "flare/agents-empty.mjs",
    write: true,
    getContents: () => "export default {};\n",
  })
  nuxt.options.alias["#flare/agents-registry"] = emptyAgentsTemplate.dst

  // Default empty tools registry fallback (overwritten when options.agents is true)
  const emptyToolsTemplate = addTemplate({
    filename: "flare/tools-empty.mjs",
    write: true,
    getContents: () => "export default {};\n",
  })
  nuxt.options.alias["#flare/tools-registry"] = emptyToolsTemplate.dst

  // Alias installed optional dependencies so user code and schemas resolve cleanly
  let hasDrizzle = false
  try {
    const drizzleDir = resolvePkgDir("drizzle-orm", nuxt.options.rootDir)
    nuxt.options.alias["drizzle-orm"] = drizzleDir
    nuxt.options.alias["drizzle-orm/"] = `${drizzleDir}/`
    hasDrizzle = true
  } catch {}
  try {
    const drizzleKitDir = resolvePkgDir("drizzle-kit", nuxt.options.rootDir)
    nuxt.options.alias["drizzle-kit"] = drizzleKitDir
    nuxt.options.alias["drizzle-kit/"] = `${drizzleKitDir}/`
  } catch {}
  try {
    const drizzleSeedDir = resolvePkgDir("drizzle-seed", nuxt.options.rootDir)
    nuxt.options.alias["drizzle-seed"] = drizzleSeedDir
    nuxt.options.alias["drizzle-seed/"] = `${drizzleSeedDir}/`
  } catch {}

  if (hasDrizzle) {
    nuxt.options.alias["nuxtflare/server"] = resolver.resolve("./runtime/server")
    nuxt.options.alias["#flare/server"] = resolver.resolve("./runtime/server")
  } else {
    const coreModules = [
      "./runtime/types/index",
      "./runtime/bindings",
      "./runtime/kv",
      "./runtime/blob",
      "./runtime/db",
      "./runtime/email",
      "./runtime/cache",
      "./runtime/ai",
      "./runtime/vectorize",
      "./runtime/queue",
      "./runtime/analytics",
      "./runtime/ratelimit",
      "./runtime/hyperdrive",
      "./runtime/browser",
      "./runtime/service",
      "./runtime/server/utils/console",
      "./runtime/realtime-server",
      "./runtime/comments-server",
      "./runtime/workflows",
      "./runtime/bots",
      "./runtime/rag",
      "./runtime/server/utils/string",
      "./runtime/server/utils/sse",
      "./runtime/server/utils/email-inbound",
      "./runtime/server/utils/lock",
      "./runtime/durable-object",
      "./runtime/mcp",
    ]
    if (hasDrizzle) {
      coreModules.push("./runtime/replica", "./runtime/drizzle")
    }
    const serverEntryTmpl = addTemplate({
      filename: "flare/server-entry.ts",
      write: true,
      getContents: () =>
        coreModules.map((m) => `export * from ${JSON.stringify(resolver.resolve(m))}`).join("\n") +
        "\n",
    })
    nuxt.options.alias["nuxtflare/server"] = serverEntryTmpl.dst
    nuxt.options.alias["#flare/server"] = serverEntryTmpl.dst
  }
  try {
    const comarkVueDir = resolvePkgDir("@comark/vue")
    nuxt.options.alias["@comark/vue/nuxt"] = resolve(comarkVueDir, "dist/nuxt.js")
    nuxt.options.alias["@comark/vue/vite"] = resolve(comarkVueDir, "dist/vite.js")
    nuxt.options.alias["@comark/vue/utils"] = resolve(comarkVueDir, "dist/utils/index.js")
    nuxt.options.alias["@comark/vue/render"] = resolve(comarkVueDir, "dist/render.js")
    nuxt.options.alias["@comark/vue/parse"] = resolve(comarkVueDir, "dist/parse.js")
    nuxt.options.alias["@comark/vue"] = resolve(comarkVueDir, "dist/index.js")
  } catch {}

  try {
    const comarkDir = resolvePkgDir("comark")
    nuxt.options.alias["comark/utils"] = resolve(comarkDir, "dist/utils/index.js")
    nuxt.options.alias["comark/render/html"] = resolve(comarkDir, "dist/render/html.js")
    nuxt.options.alias["comark/render"] = resolve(comarkDir, "dist/render/index.js")
    nuxt.options.alias["comark/parse"] = resolve(comarkDir, "dist/index.js")
    nuxt.options.alias["comark/plugins/shiki"] = resolve(comarkDir, "dist/plugins/shiki.js")
    nuxt.options.alias["comark/plugins/shiki.js"] = resolve(comarkDir, "dist/plugins/shiki.js")
    nuxt.options.alias["comark/internal"] = resolve(comarkDir, "dist/internal")
    nuxt.options.alias["comark/internal/"] = `${resolve(comarkDir, "dist/internal")}/`
    nuxt.options.alias["comark"] = resolve(comarkDir, "dist/index.js")
  } catch {}

  try {
    const shikiDir = resolvePkgDir("shiki")
    nuxt.options.alias["shiki/engine/javascript"] = resolve(shikiDir, "dist/engine-javascript.mjs")
    nuxt.options.alias["shiki/engine/oniguruma"] = resolve(shikiDir, "dist/engine-oniguruma.mjs")
    nuxt.options.alias["shiki/core"] = resolve(shikiDir, "dist/core.mjs")
    nuxt.options.alias["shiki/bundle/full"] = resolve(shikiDir, "dist/bundle-full.mjs")
    nuxt.options.alias["shiki/bundle/web"] = resolve(shikiDir, "dist/bundle-web.mjs")
    nuxt.options.alias["shiki/langs/"] = `${resolve(shikiDir, "dist/langs")}/`
    nuxt.options.alias["shiki/langs"] = resolve(shikiDir, "dist/langs.mjs")
    nuxt.options.alias["shiki/themes/"] = `${resolve(shikiDir, "dist/themes")}/`
    nuxt.options.alias["shiki/themes"] = resolve(shikiDir, "dist/themes.mjs")
    nuxt.options.alias["shiki/wasm"] = resolve(shikiDir, "dist/wasm.mjs")
    nuxt.options.alias["shiki/dist"] = resolve(shikiDir, "dist")
    nuxt.options.alias["shiki/dist/"] = `${resolve(shikiDir, "dist")}/`
    nuxt.options.alias["shiki"] = resolve(shikiDir, "dist/index.mjs")

    function resolveShikiDep(name: string): string {
      try {
        const req = createRequire(resolve(shikiDir, "package.json"))
        const entry = req.resolve(name)
        let cur = dirname(entry)
        while (cur && cur !== dirname(cur)) {
          if (existsSync(resolve(cur, "package.json"))) return cur
          cur = dirname(cur)
        }
        return ""
      } catch {
        return ""
      }
    }

    const langsDir = resolveShikiDep("@shikijs/langs")
    const themesDir = resolveShikiDep("@shikijs/themes")
    const coreDir = resolveShikiDep("@shikijs/core")
    const primitiveDir = resolveShikiDep("@shikijs/primitive")
    const engineJsDir = resolveShikiDep("@shikijs/engine-javascript")
    const typesDir = resolveShikiDep("@shikijs/types")
    const textmateDir = resolveShikiDep("@shikijs/vscode-textmate")

    if (coreDir) {
      nuxt.options.alias["@shikijs/core"] = resolve(coreDir, "dist/index.mjs")
      nuxt.options.alias["@shikijs/core/"] = `${resolve(coreDir, "dist")}/`
    }
    if (primitiveDir) {
      nuxt.options.alias["@shikijs/primitive"] = resolve(primitiveDir, "dist/index.mjs")
      nuxt.options.alias["@shikijs/primitive/"] = `${resolve(primitiveDir, "dist")}/`
    }
    if (engineJsDir) {
      nuxt.options.alias["@shikijs/engine-javascript"] = resolve(engineJsDir, "dist/index.mjs")
    }
    if (typesDir) {
      nuxt.options.alias["@shikijs/types"] = resolve(typesDir, "dist/index.mjs")
      nuxt.options.alias["@shikijs/types/"] = `${resolve(typesDir, "dist")}/`
    }
    if (textmateDir) {
      nuxt.options.alias["@shikijs/vscode-textmate"] = resolve(textmateDir, "dist/index.js")
    }
    if (langsDir) {
      nuxt.options.alias["@shikijs/langs"] = resolve(langsDir, "dist/index.mjs")
      nuxt.options.alias["@shikijs/langs/"] = `${resolve(langsDir, "dist")}/`
      try {
        const files = readdirSync(resolve(langsDir, "dist")).filter((f) => f.endsWith(".mjs"))
        for (const f of files) {
          const name = f.replace(/\.mjs$/, "")
          nuxt.options.alias[`@shikijs/langs/${name}`] = resolve(langsDir, "dist", f)
        }
      } catch {}
    }
    if (themesDir) {
      nuxt.options.alias["@shikijs/themes"] = resolve(themesDir, "dist/index.mjs")
      nuxt.options.alias["@shikijs/themes/"] = `${resolve(themesDir, "dist")}/`
      try {
        const files = readdirSync(resolve(themesDir, "dist")).filter((f) => f.endsWith(".mjs"))
        for (const f of files) {
          const name = f.replace(/\.mjs$/, "")
          nuxt.options.alias[`@shikijs/themes/${name}`] = resolve(themesDir, "dist", f)
        }
      } catch {}
    }
  } catch {}
}
