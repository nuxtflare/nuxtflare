import { existsSync, readFileSync } from "node:fs"

import { resolve } from "pathe"

import { getWranglerBin, loadDotEnv, readWranglerConfig } from "../../utils.js"

export { getWranglerBin, loadDotEnv, readWranglerConfig }

export function resolveStorageBucket(
  cwd: string,
  args: { bucket?: string; binding?: string },
): string {
  // 1. Explicit bucket argument
  if (args.bucket) {
    return args.bucket
  }

  // 2. Environment variables
  const envBucket =
    process.env.FLARE_STORAGE_BUCKET ||
    process.env.FLARE_BLOB_BUCKET ||
    process.env.STORAGE_BUCKET ||
    process.env.BLOB_NAME
  if (envBucket) {
    return envBucket
  }

  // 3. Inspect wrangler.json
  const config = readWranglerConfig(cwd)
  if (Array.isArray(config?.r2_buckets) && config.r2_buckets.length > 0) {
    if (args.binding) {
      const matched = config.r2_buckets.find((b: any) => b.binding === args.binding)
      if (matched?.bucket_name) return matched.bucket_name
    }
    const first = config.r2_buckets[0]
    if (first?.bucket_name) return first.bucket_name
  }

  // 4. Default fallback
  return "storage"
}
