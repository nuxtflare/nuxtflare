import { addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"

export async function setupSecretsStore(
  options: FlareOptions,
  _nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  _logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (!options.secretsStore) return

  const runtimePath = resolver.resolve("./runtime/secrets-store")
  addServerImports([
    {
      name: "secretsStore",
      from: runtimePath,
    },
    {
      name: "useSecretsStore",
      from: runtimePath,
    },
    {
      name: "getStoreSecret",
      from: runtimePath,
    },
    {
      name: "getSecretsStoreBinding",
      from: runtimePath,
    },
  ])
}
