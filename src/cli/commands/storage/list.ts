import { spawnSync } from "node:child_process"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv, resolveStorageBucket } from "./helpers.js"

export const list = defineCommand({
  meta: {
    name: "list",
    description: "List objects in a Cloudflare R2 / Storage bucket",
  },
  args: {
    bucket: {
      type: "string",
      description: "R2 bucket name (defaults to auto-detected or 'storage')",
    },
    binding: {
      type: "string",
      description: "R2 binding name from wrangler.json",
    },
    prefix: {
      type: "string",
      description: "Filter objects with a specific key prefix",
    },
    local: {
      type: "boolean",
      description: "Interact with local development R2 store",
      default: false,
    },
    remote: {
      type: "boolean",
      description: "Interact with remote Cloudflare R2 store",
      default: false,
    },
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
    const bucket = resolveStorageBucket(cwd, args)

    console.log(`🔍 [flare] Listing objects in bucket "${bucket}"...`)

    const wranglerArgs = ["r2", "object", "list", bucket]

    if (args.prefix) {
      wranglerArgs.push("--prefix", args.prefix)
    }
    if (args.local) {
      wranglerArgs.push("--local")
    } else if (args.remote) {
      wranglerArgs.push("--remote")
    }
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
