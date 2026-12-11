import { spawnSync } from "node:child_process"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv, resolveStorageBucket } from "./helpers.js"

export const deleteStorage = defineCommand({
  meta: {
    name: "delete",
    description: "Delete an object from Cloudflare R2 / Storage",
  },
  args: {
    key: {
      type: "positional",
      description: "Remote storage key to delete",
      required: true,
    },
    bucket: {
      type: "string",
      description: "R2 bucket name (defaults to auto-detected or 'storage')",
    },
    binding: {
      type: "string",
      description: "R2 binding name from wrangler.json",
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

    console.log(`🗑️  [flare] Deleting "${bucket}/${args.key}" from storage...`)

    const wranglerArgs = ["r2", "object", "delete", `${bucket}/${args.key}`]

    if (args.local) {
      wranglerArgs.push("--local")
    } else if (args.remote) {
      wranglerArgs.push("--remote")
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
