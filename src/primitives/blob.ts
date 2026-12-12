import { existsSync } from "node:fs"
import { pathToFileURL } from "node:url"

import { addServerImports, addComponent, addImports, addTemplate, hasNuxtModule } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, BlobOptions } from "../types"
import { setDefaultBinding } from "../utils/bindings"
import { discoverBlobs } from "../utils/kv-blob"

export async function setupBlob(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const layers = (nuxt.options as any)._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  const allBlobs = discoverBlobs(layers, options)
  const hasAny = allBlobs.length > 0
  const hasPrimary = allBlobs.some((b) => b.isPrimary)

  // Always register defineBlob auto-import when kv/ folder exists or option set
  const isEnabled = hasAny || !!options.blob || !!options.r2
  if (!isEnabled) return

  if (hasPrimary) {
    const primary = allBlobs.find((b) => b.isPrimary)!
    setDefaultBinding(nuxt, "blob", primary.binding)
  }

  // Load blob bucket configs from blob/*.ts files for per-bucket maxSize/allowedTypes enforcement
  const blobConfigs: Record<string, any> = {}
  for (const b of allBlobs) {
    if (!b.filePath || !existsSync(b.filePath)) continue
    try {
      const mod = await import(pathToFileURL(b.filePath).href)
      const def = mod?.default
      if (def && typeof def === "object") {
        blobConfigs[b.name] = def
        blobConfigs[b.binding] = def
        if (b.isPrimary) {
          blobConfigs["default"] = def
        }
      }
    } catch (err: any) {
      logger.warn(`[flare] Failed to load Blob config "${b.filePath}":`, err?.message || err)
    }
  }
  if (Object.keys(blobConfigs).length > 0) {
    ;(globalThis as any).__flare_blob_configs__ = {
      ...(globalThis as any).__flare_blob_configs__,
      ...blobConfigs,
    }
  }

  // ── Resolve primary blob config for Nuxt runtimeConfig ───────────────────
  const primaryBlob = allBlobs.find((b) => b.isPrimary)
  const primaryFileCfg: BlobOptions =
    primaryBlob?.filePath && blobConfigs[primaryBlob.name]
      ? (blobConfigs[primaryBlob.name] as BlobOptions)
      : {}

  // Merge options.blob (flat StorageOptions) + primaryFileCfg (file wins)
  const flatBlobOpt: BlobOptions =
    options.blob && typeof options.blob === "object" && !Array.isArray(options.blob)
      ? (options.blob as BlobOptions)
      : {}
  const blobConfig: BlobOptions = { ...flatBlobOpt, ...primaryFileCfg }
  const storagePrefix = blobConfig.prefix || "/api/storage"

  if (hasPrimary) {
    const appRuntimeConfig = (nuxt.options.runtimeConfig =
      nuxt.options.runtimeConfig || {}) as Record<string, any>
    appRuntimeConfig.flare = appRuntimeConfig.flare || {}
    appRuntimeConfig.flare.blob = { ...blobConfig, prefix: storagePrefix }
    appRuntimeConfig.flare.storage = appRuntimeConfig.flare.blob

    const publicConfig = (appRuntimeConfig.public = appRuntimeConfig.public || {}) as Record<
      string,
      any
    >
    publicConfig.flare = publicConfig.flare || {}
    publicConfig.flare.blob = {
      prefix: storagePrefix,
      cdnUrl: blobConfig.cdnUrl,
      maxSize: blobConfig.maxSize || "20MB",
      allowedTypes: blobConfig.allowedTypes || ["*"],
      scope: blobConfig.scope || "public",
      images: blobConfig.images,
    }
    publicConfig.flare.storage = publicConfig.flare.blob
  }

  // ── Server auto-imports & named secondary blob clients ───────────────────
  const blobRuntime = resolver.resolve("./runtime/blob")
  // Local re-export template keeps server-imports.d.ts relative on Windows cross-drive setups
  const blobRuntimeTmpl = addTemplate({
    filename: "flare/blob-runtime.ts",
    write: true,
    getContents: () => `export * from ${JSON.stringify(blobRuntime)}\n`,
  })

  const baseImports = [
    "storage",
    "handleBlob",
    "handleStorage",
    "createBlob",
    "createStorage",
    "useBlob",
    "getR2Binding",
    "ensureBlob",
    "defineBlob",
  ].map((name) => ({ name, from: blobRuntimeTmpl.dst }))

  const secondaryBlobs = allBlobs.filter((b) => !b.isPrimary)
  if (secondaryBlobs.length > 0) {
    const clientsTmpl = addTemplate({
      filename: "flare/blob-clients.ts",
      write: true,
      getContents() {
        const lines = [
          `import { createBlob, blob as _baseBlob } from ${JSON.stringify(blobRuntime)}`,
          `import type { NuxtFlareBlob } from ${JSON.stringify(blobRuntime)}`,
          `const _blobClients: Record<string, NuxtFlareBlob> = {}`,
        ]
        for (const b of secondaryBlobs) {
          const camel = b.name.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
          const exportName = `blob${camel.charAt(0).toUpperCase()}${camel.slice(1)}`
          lines.push(`export const ${exportName} = createBlob(${JSON.stringify(b.binding)})`)
          lines.push(`_blobClients[${JSON.stringify(b.name)}] = ${exportName}`)
        }
        lines.push(
          `(globalThis as any).__flare_blob_clients__ = { ...((globalThis as any).__flare_blob_clients__ || {}), ..._blobClients }`,
        )
        const namesUnion = secondaryBlobs.map((b) => JSON.stringify(b.name)).join(" | ")
        lines.push(
          `export const blob = _baseBlob as typeof _baseBlob & ((name: ${namesUnion}) => NuxtFlareBlob)`,
        )
        return lines.join("\n") + "\n"
      },
    })

    addServerImports([
      { name: "blob", from: clientsTmpl.dst },
      ...baseImports,
      ...secondaryBlobs.map((b) => {
        const camel = b.name.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
        const exportName = `blob${camel.charAt(0).toUpperCase()}${camel.slice(1)}`
        return {
          name: exportName,
          from: clientsTmpl.dst,
          as: exportName,
        }
      }),
    ])
  } else {
    addServerImports([{ name: "blob", from: blobRuntimeTmpl.dst }, ...baseImports])
  }

  // ── Client composables + components (primary only) ─────────────────────
  if (hasPrimary) {
    addImports([
      { name: "useUpload", from: resolver.resolve("./runtime/app/composables/storage") },
      { name: "useBlobUrl", from: resolver.resolve("./runtime/app/composables/storage") },
      { name: "getBlobUrl", from: resolver.resolve("./runtime/app/composables/storage") },
      {
        name: "useResumableUpload",
        from: resolver.resolve("./runtime/app/composables/storage"),
      },
      { name: "createUploadUrl", from: resolver.resolve("./runtime/app/composables/storage") },
    ])

    addComponent({
      name: "FlareImg",
      filePath: resolver.resolve("./runtime/app/components/FlareImg"),
    })

    // ── Nuxt UI zero-config FlareImg integration ──────────────────────────────
    const blobUiEnabled = blobConfig.ui !== false
    if (blobUiEnabled && hasNuxtModule("@nuxt/ui")) {
      const blobExplicitlyConfigured = !!(
        blobConfig.binding ||
        blobConfig.cdnUrl ||
        blobConfig.uiImage
      )
      if (blobExplicitlyConfigured) {
        nuxt.options.alias["#build/ui-image-component"] = resolver.resolve(
          "./runtime/app/components/FlareImg",
        )
      }
    }

    addServerImports([
      { name: "handleUpload", from: resolver.resolve("./runtime/server/utils/storage") },
      { name: "uploadStorageFile", from: resolver.resolve("./runtime/server/utils/storage") },
      { name: "buildStorageUrl", from: resolver.resolve("./runtime/server/utils/storage") },
      { name: "deleteStorageFile", from: resolver.resolve("./runtime/server/utils/storage") },
      { name: "serveStorageFile", from: resolver.resolve("./runtime/server/utils/storage") },
      {
        name: "createPresignedUploadTicket",
        from: resolver.resolve("./runtime/server/utils/storage"),
      },
      {
        name: "createPresignedUploadUrl",
        from: resolver.resolve("./runtime/server/utils/storage"),
      },
      { name: "createSignedBlobToken", from: resolver.resolve("./runtime/server/utils/storage") },
      { name: "verifySignedBlobToken", from: resolver.resolve("./runtime/server/utils/storage") },
      { name: "getDownloadUrl", from: resolver.resolve("./runtime/server/utils/storage") },
      { name: "listStorageFiles", from: resolver.resolve("./runtime/server/utils/storage") },
      { name: "getStorageConfig", from: resolver.resolve("./runtime/server/utils/storage") },
    ])
  }

  // ── Typed secondary blob .d.ts ─────────────────────────────────────────
  if (secondaryBlobs.length > 0) {
    addTemplate({
      filename: "flare.blob.d.ts",
      write: true,
      getContents() {
        const lines = [
          `// Auto-generated by flare — multi-Blob typed clients`,
          `import type { NuxtFlareBlob } from "nuxtflare/server"`,
        ]
        for (const b of secondaryBlobs) {
          const camel = b.name.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
          const exported = `blob${camel.charAt(0).toUpperCase()}${camel.slice(1)}`
          lines.push(`export declare const ${exported}: NuxtFlareBlob // binding: ${b.binding}`)
        }
        return lines.join("\n") + "\n"
      },
    })
  }

  logger.info(
    `[flare] Blob: ${allBlobs.map((b) => `${b.binding}${b.isPrimary ? " (primary)" : ""}`).join(", ")}`,
  )
}
