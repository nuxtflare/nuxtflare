import { existsSync } from "node:fs"
import { pathToFileURL } from "node:url"

import { addServerImports, addTemplate } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { setDefaultBinding } from "../utils/bindings"
import { discoverKVs } from "../utils/kv-blob"

export async function setupKV(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const layers = (nuxt.options as any)._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  const allKVs = discoverKVs(layers, options)
  const hasAny = allKVs.length > 0
  const hasPrimary = allKVs.some((k) => k.isPrimary)

  if (!hasAny) return

  // Persist resolved primary binding for both Node dev and edge runtimeConfig
  if (hasPrimary) {
    const primary = allKVs.find((k) => k.isPrimary)!
    setDefaultBinding(nuxt, "kv", primary.binding)
  }

  // Load defineKV() configs from kv/*.ts files and register them on globalThis
  // so createKV() can resolve per-binding TTL/ttls at runtime in dev
  const kvConfigs: Record<string, any> = {}
  for (const kv of allKVs) {
    if (!kv.filePath || !existsSync(kv.filePath)) continue
    try {
      const mod = await import(pathToFileURL(kv.filePath).href)
      const def = mod?.default
      if (def && typeof def === "object") {
        kvConfigs[kv.name] = def
        kvConfigs[kv.binding] = def
        if (kv.isPrimary) {
          kvConfigs["default"] = def
          kvConfigs["kv"] = def
        }
      }
    } catch (err: any) {
      logger.warn(`[flare] Failed to load KV config "${kv.filePath}":`, err?.message || err)
    }
  }
  if (Object.keys(kvConfigs).length > 0) {
    ;(globalThis as any).__flare_kv_configs__ = {
      ...(globalThis as any).__flare_kv_configs__,
      ...kvConfigs,
    }
  }

  const kvRuntime = resolver.resolve("./runtime/kv")
  const kvRuntimeTmpl = addTemplate({
    filename: "flare/kv-runtime.ts",
    write: true,
    getContents: () => `export * from ${JSON.stringify(kvRuntime)}\n`,
  })

  // Auto-import typed `kv` client when a primary KV file or secondary KVs exist
  const primary = allKVs.find((k) => k.isPrimary)
  const secondaryKVs = allKVs.filter((k) => !k.isPrimary)
  if (secondaryKVs.length > 0 || primary?.filePath) {
    const clientsTmpl = addTemplate({
      filename: "flare/kv-clients.ts",
      write: true,
      getContents() {
        const lines = [
          `import { createKV, kv as _baseKv } from ${JSON.stringify(kvRuntime)}`,
          `import type { KVNamespaceConfig, NuxtFlareKV } from ${JSON.stringify(kvRuntime)}`,
        ]

        if (primary?.filePath) {
          lines.push(
            `import type _primaryDef from ${JSON.stringify(primary.filePath.replace(/\.ts$/, ""))}`,
            `type _InferKVKeys<T> = T extends KVNamespaceConfig<infer K> ? K : Record<string, any>`,
            `type _PrimaryKV = NuxtFlareKV<_InferKVKeys<typeof _primaryDef>>`,
          )
        } else {
          lines.push(`type _PrimaryKV = NuxtFlareKV`)
        }

        const secondaryTypeMap: string[] = []
        if (secondaryKVs.length > 0) {
          lines.push(`const _kvClients: Record<string, NuxtFlareKV> = {}`)
          for (const k of secondaryKVs) {
            const camel = k.name.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
            const exportName = `kv${camel.charAt(0).toUpperCase()}${camel.slice(1)}`
            if (k.filePath) {
              const defVar = `_${exportName}Def`
              lines.push(
                `import type ${defVar} from ${JSON.stringify(k.filePath.replace(/\.ts$/, ""))}`,
                `type _${exportName}Keys = typeof ${defVar} extends KVNamespaceConfig<infer K> ? K : Record<string, any>`,
                `export const ${exportName} = createKV(${JSON.stringify(k.binding)}) as NuxtFlareKV<_${exportName}Keys>`,
              )
              secondaryTypeMap.push(
                `(name: ${JSON.stringify(k.name)}): NuxtFlareKV<_${exportName}Keys>`,
              )
            } else {
              lines.push(`export const ${exportName} = createKV(${JSON.stringify(k.binding)})`)
              secondaryTypeMap.push(`(name: ${JSON.stringify(k.name)}): NuxtFlareKV`)
            }
            lines.push(`_kvClients[${JSON.stringify(k.name)}] = ${exportName}`)
          }
          lines.push(
            `(globalThis as any).__flare_kv_clients__ = { ...((globalThis as any).__flare_kv_clients__ || {}), ..._kvClients }`,
          )
        }

        const callableType =
          secondaryTypeMap.length > 0
            ? `(${secondaryTypeMap.join(" & ")})`
            : `((name?: string) => NuxtFlareKV)`

        lines.push(`export const kv = _baseKv as unknown as _PrimaryKV & ${callableType}`)
        return lines.join("\n") + "\n"
      },
    })

    // Auto-imports: override `kv` with typed primary/secondary-aware client, plus core helpers
    addServerImports([
      { name: "kv", from: clientsTmpl.dst },
      { name: "useKV", from: kvRuntimeTmpl.dst },
      { name: "useKv", from: kvRuntimeTmpl.dst },
      { name: "createKV", from: kvRuntimeTmpl.dst },
      { name: "getKVBinding", from: kvRuntimeTmpl.dst },
      { name: "getKVStorage", from: kvRuntimeTmpl.dst },
      { name: "defineKV", from: kvRuntimeTmpl.dst },
      ...secondaryKVs.map((k) => {
        const camel = k.name.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
        const exportName = `kv${camel.charAt(0).toUpperCase()}${camel.slice(1)}`
        return {
          name: exportName,
          from: clientsTmpl.dst,
          as: exportName,
        }
      }),
    ])

    if (secondaryKVs.length > 0) {
      addTemplate({
        filename: "flare.kv.d.ts",
        write: true,
        getContents() {
          const lines = [
            `// Auto-generated by flare — multi-KV typed clients`,
            `import type { NuxtFlareKV } from ${JSON.stringify(kvRuntime)}`,
          ]
          for (const k of secondaryKVs) {
            const camel = k.name.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
            const exported = `kv${camel.charAt(0).toUpperCase()}${camel.slice(1)}`
            lines.push(`export declare const ${exported}: NuxtFlareKV // binding: ${k.binding}`)
          }
          return lines.join("\n") + "\n"
        },
      })
    }
  } else {
    // Auto-imports: core KV helpers when only primary KV is active
    addServerImports([
      { name: "kv", from: kvRuntimeTmpl.dst },
      { name: "useKV", from: kvRuntimeTmpl.dst },
      { name: "useKv", from: kvRuntimeTmpl.dst },
      { name: "createKV", from: kvRuntimeTmpl.dst },
      { name: "getKVBinding", from: kvRuntimeTmpl.dst },
      { name: "getKVStorage", from: kvRuntimeTmpl.dst },
      { name: "defineKV", from: kvRuntimeTmpl.dst },
    ])
  }

  logger.info(
    `[flare] KV: ${allKVs.map((k) => `${k.binding}${k.isPrimary ? " (primary)" : ""}`).join(", ")}`,
  )
}
