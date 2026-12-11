import { spawnSync } from "node:child_process"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv } from "./helpers.js"

export const buckets = defineCommand({
  meta: {
    name: "buckets",
    description: "List all R2 buckets in your Cloudflare account",
  },
  args: {
    json: {
      type: "boolean",
      description: "Output in JSON format",
      default: false,
    },
    cwd: {
      type: "string",
      description: "Working directory",
      default: ".",
    },
  },
  async run({ args }) {
    const cwd = resolve(process.cwd(), args.cwd)
    loadDotEnv(cwd)

    await ensurePackage("wrangler", {
      cwd,
      purpose: "managing Cloudflare R2 / Storage",
    })
    const wrangler = getWranglerBin(cwd)

    console.log(`📋 [flare] Fetching Cloudflare R2 buckets...\n`)

    const wranglerArgs = ["r2", "bucket", "list"]
    if (args.json) {
      wranglerArgs.push("--json")
    }

    const result = spawnSync(wrangler, wranglerArgs, {
      cwd,
      stdio: "inherit",
      env: process.env,
      shell: process.platform === "win32",
    })

    if (result.status !== 0) {
      process.exit(result.status ?? 1)
    }
  },
})
