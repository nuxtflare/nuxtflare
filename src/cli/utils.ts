import { existsSync, readFileSync, writeFileSync } from "node:fs"

import { join, resolve } from "pathe"

import { parseJsonc } from "../utils/jsonc.js"
import { resolveBinaryPath } from "../utils/pkg.js"

/** Resolves the local or global `wrangler` binary path. */
export function getWranglerBin(cwd: string = process.cwd()): string {
  return (
    resolveBinaryPath("wrangler", cwd) ||
    resolveBinaryPath("wrangler") ||
    (process.platform === "win32" ? "wrangler.cmd" : "wrangler")
  )
}

/** Loads `.env` key-value pairs from `cwd` into `process.env` without overwriting existing vars. */
export function loadDotEnv(cwd: string, options?: { stripDummyCloudflareVars?: boolean }): void {
  const envPath = join(cwd, ".env")
  if (!existsSync(envPath)) return

  try {
    const raw = readFileSync(envPath, "utf8")
    let hasDummy = false
    const cleanedLines: string[] = []

    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith("#")) {
        cleanedLines.push(line)
        continue
      }
      const eqIdx = trimmed.indexOf("=")
      if (eqIdx === -1) {
        cleanedLines.push(line)
        continue
      }
      const key = trimmed.slice(0, eqIdx).trim()
      let val = trimmed.slice(eqIdx + 1).trim()
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1)
      }
      if (
        options?.stripDummyCloudflareVars &&
        (key === "CLOUDFLARE_API_TOKEN" ||
          key === "CLOUDFLARE_ACCOUNT_ID" ||
          key === "CF_API_TOKEN") &&
        (val.startsWith("dummy-") ||
          val === "dummy-dev-api-token" ||
          val === "dummy-dev-account-id")
      ) {
        hasDummy = true
        if (
          process.env[key] &&
          (process.env[key]!.startsWith("dummy-") || process.env[key] === val)
        ) {
          delete process.env[key]
        }
        continue
      }
      cleanedLines.push(line)
      if (process.env[key] === undefined) {
        process.env[key] = val
      }
    }

    if (hasDummy) {
      writeFileSync(envPath, cleanedLines.join("\n"), "utf8")
    }
  } catch {}
}

/** Reads the first available generated or project Wrangler config file in `cwd`. */
export function readWranglerConfig(cwd: string): any {
  const candidateConfigs = [
    resolve(cwd, ".output/server/wrangler.json"),
    resolve(cwd, "wrangler.jsonc"),
    resolve(cwd, "wrangler.json"),
    resolve(cwd, ".nuxt/wrangler.json"),
  ]
  for (const p of candidateConfigs) {
    if (existsSync(p)) {
      try {
        return parseJsonc(readFileSync(p, "utf8"))
      } catch {}
    }
  }
  return null
}
