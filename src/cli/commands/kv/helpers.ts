import { existsSync, readFileSync } from "node:fs"

import { resolve } from "pathe"

import { getWranglerBin, loadDotEnv, readWranglerConfig } from "../../utils.js"

export { getWranglerBin, loadDotEnv, readWranglerConfig }

export function resolveKvTargetArgs(
  cwd: string,
  args: { binding?: string; namespaceId?: string; local?: boolean; remote?: boolean },
): string[] {
  const result: string[] = []

  // 1. Explicit namespace id
  if (args.namespaceId) {
    result.push("--namespace-id", args.namespaceId)
  } else if (args.binding) {
    // 2. Explicit binding name
    result.push("--binding", args.binding)
  } else if (process.env.FLARE_KV_ID || process.env.KV_ID) {
    // 3. Environment variable namespace ID
    result.push("--namespace-id", (process.env.FLARE_KV_ID || process.env.KV_ID)!)
  } else if (process.env.FLARE_KV_BINDING || process.env.KV_BINDING) {
    // 4. Environment variable binding name
    result.push("--binding", (process.env.FLARE_KV_BINDING || process.env.KV_BINDING)!)
  } else {
    // 5. Detect from wrangler.json
    const config = readWranglerConfig(cwd)
    const firstKv = config?.kv_namespaces?.[0]
    if (firstKv?.binding) {
      result.push("--binding", firstKv.binding)
    } else if (firstKv?.id) {
      result.push("--namespace-id", firstKv.id)
    } else {
      // Default fallback binding
      result.push("--binding", "KV")
    }
  }

  if (args.remote) {
    result.push("--remote")
  } else if (args.local) {
    result.push("--local")
  }

  return result
}
