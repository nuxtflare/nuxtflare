import { addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { resolveBindingName } from "../utils/bindings"

export async function setupVersionMetadata(
  options: FlareOptions,
  _nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  _logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (!options.versionMetadata) return

  const bindingOverride =
    typeof options.versionMetadata === "object" ? options.versionMetadata.binding : undefined
  process.env.FLARE_DEFAULT_VERSIONMETADATA_BINDING = resolveBindingName(
    "versionMetadata",
    bindingOverride,
    "CF_VERSION_METADATA",
  )

  const runtimePath = resolver.resolve("./runtime/version-metadata")
  addServerImports([
    {
      name: "versionMetadata",
      from: runtimePath,
    },
    {
      name: "useVersionMetadata",
      from: runtimePath,
    },
    {
      name: "getVersionMetadata",
      from: runtimePath,
    },
    {
      name: "getVersionMetadataBinding",
      from: runtimePath,
    },
  ])
}
