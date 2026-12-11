import { existsSync, readFileSync } from "node:fs"

import { defineCommand } from "citty"
import { join, resolve } from "pathe"

import { ensurePackage, spawnBinSync } from "../../utils/pkg.js"
import { getWranglerBin } from "../utils.js"

function parseDotEnv(cwd: string): Record<string, string> {
  const envPath = join(cwd, ".env")
  if (!existsSync(envPath)) return {}

  const result: Record<string, string> = {}
  try {
    const raw = readFileSync(envPath, "utf8")
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith("#")) continue
      const eqIdx = trimmed.indexOf("=")
      if (eqIdx === -1) continue
      const key = trimmed.slice(0, eqIdx).trim()
      let val = trimmed.slice(eqIdx + 1).trim()
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1)
      }
      result[key] = val
    }
  } catch {}
  return result
}

/** Filter out keys that are binding identifiers or Cloudflare metadata, leaving pure secrets. */
function isSecretKey(key: string): boolean {
  const upper = key.toUpperCase()
  // Exclude Cloudflare account/zone IDs or binding pointers that belong in wrangler.json
  if (
    upper.startsWith("FLARE_") &&
    (upper.endsWith("_ID") ||
      upper.endsWith("_BINDING") ||
      upper.endsWith("_BUCKET") ||
      upper.endsWith("_NAME"))
  ) {
    return false
  }
  if (upper === "CLOUDFLARE_ACCOUNT_ID" || upper === "CF_ACCOUNT_ID") return false
  if (upper === "NODE_ENV" || upper === "PORT" || upper === "HOST") return false

  // Secret signals
  return (
    upper.includes("SECRET") ||
    upper.includes("PASSWORD") ||
    upper.includes("TOKEN") ||
    upper.includes("KEY") ||
    upper.includes("AUTH") ||
    upper.includes("PRIVATE") ||
    upper.includes("SIGNING") ||
    upper.includes("CREDENTIAL")
  )
}

const pushSecret = defineCommand({
  meta: {
    name: "push",
    description: "Sync secrets from local .env directly to Cloudflare Workers secrets",
  },
  args: {
    name: {
      type: "string",
      description: "Cloudflare Worker script name (defaults to project name in package.json)",
    },
    env: {
      type: "string",
      description: "Cloudflare Worker environment (e.g. production, preview)",
    },
    cwd: {
      type: "string",
      description: "Working directory",
      default: ".",
    },
  },
  async run({ args }) {
    const cwd = resolve(process.cwd(), args.cwd)
    const envVars = parseDotEnv(cwd)
    const secretEntries = Object.entries(envVars).filter(([k]) => isSecretKey(k))

    if (secretEntries.length === 0) {
      console.log("ℹ️  [flare] No secret keys detected in .env to synchronize.")
      return
    }

    console.log(
      `\n🔐 [flare] Found ${secretEntries.length} secrets to synchronize with Cloudflare Workers:`,
    )
    for (const [k] of secretEntries) {
      console.log(`   • ${k}`)
    }

    await ensurePackage("wrangler", {
      cwd,
      purpose: "pushing Cloudflare Worker secrets",
    })
    const wrangler = getWranglerBin(cwd)

    const secretJson: Record<string, string> = {}
    for (const [k, v] of secretEntries) {
      secretJson[k] = v
    }

    console.log("\n🚀 [flare] Uploading secrets via wrangler secret:bulk...")
    const wranglerArgs = ["secret:bulk"]
    if (args.env) wranglerArgs.push("--env", args.env)

    const res = spawnBinSync(wrangler, wranglerArgs, {
      cwd,
      input: JSON.stringify(secretJson),
      encoding: "utf8",
    })

    if (res.status === 0) {
      console.log("\n✅ [flare] All secrets synchronized successfully with Cloudflare Workers!\n")
    } else {
      // Fallback: put individual secrets if secret:bulk is not supported on older wrangler versions
      console.log("ℹ️  [flare] Falling back to individual `wrangler secret put`...")
      let failed = 0
      for (const [k, v] of secretEntries) {
        const putArgs = ["secret", "put", k]
        if (args.env) putArgs.push("--env", args.env)
        const putRes = spawnBinSync(wrangler, putArgs, {
          cwd,
          input: v,
          encoding: "utf8",
        })
        if (putRes.status === 0) {
          console.log(`   ✔ Synced ${k}`)
        } else {
          console.error(`   ✖ Failed to sync ${k}`)
          failed++
        }
      }
      if (failed === 0) {
        console.log("\n✅ [flare] All secrets synchronized successfully!\n")
      } else {
        console.error(`\n⚠️  [flare] Completed with ${failed} failed secret(s).\n`)
      }
    }
  },
})

const pullSecret = defineCommand({
  meta: {
    name: "pull",
    description: "List or pull Cloudflare Worker secrets into a local .env.local file",
  },
  args: {
    name: {
      type: "string",
      description: "Cloudflare Worker script name",
    },
    env: {
      type: "string",
      description: "Cloudflare Worker environment",
    },
    cwd: {
      type: "string",
      description: "Working directory",
      default: ".",
    },
  },
  async run({ args }) {
    const cwd = resolve(process.cwd(), args.cwd)
    await ensurePackage("wrangler", {
      cwd,
      purpose: "listing Cloudflare Worker secrets",
    })
    const wrangler = getWranglerBin(cwd)

    console.log("\n🔍 [flare] Fetching Cloudflare Worker secrets list...")
    const listArgs = ["secret", "list"]
    if (args.env) listArgs.push("--env", args.env)

    const res = spawnBinSync(wrangler, listArgs, {
      cwd,
      stdio: "inherit",
    })

    if (res.status !== 0) {
      console.error("\n❌ [flare] Failed to retrieve secrets from Cloudflare.")
      process.exit(res.status ?? 1)
    }

    console.log(
      "\n💡 Note: Cloudflare encrypted secrets cannot be downloaded in plaintext for security.",
    )
    console.log("   The list above displays the secrets currently active on the edge.\n")
  },
})

export const secret = defineCommand({
  meta: {
    name: "secret",
    description: "Manage and synchronize encrypted Cloudflare Workers secrets with .env",
  },
  subCommands: {
    push: pushSecret,
    pull: pullSecret,
    list: pullSecret,
    ls: pullSecret,
  },
})
