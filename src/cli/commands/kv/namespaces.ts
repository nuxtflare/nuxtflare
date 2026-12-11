import { spawnSync } from "node:child_process"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv } from "./helpers.js"

export const namespaces = defineCommand({
  meta: {
    name: "namespaces",
    description: "List all KV namespaces in your Cloudflare account",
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
      purpose: "managing Cloudflare KV",
    })
    const wrangler = getWranglerBin(cwd)

    console.log(`📋 [flare] Fetching Cloudflare KV namespaces...\n`)

    const wranglerArgs = ["kv", "namespace", "list"]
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
