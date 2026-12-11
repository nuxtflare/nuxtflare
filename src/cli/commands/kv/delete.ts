import { spawnSync } from "node:child_process"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv, resolveKvTargetArgs } from "./helpers.js"

export const deleteKv = defineCommand({
  meta: {
    name: "delete",
    description: "Delete a key from Cloudflare KV",
  },
  args: {
    key: {
      type: "positional",
      description: "Key name to delete",
      required: true,
    },
    binding: {
      type: "string",
      description: "KV binding name from wrangler.json (defaults to auto-detected or 'KV')",
    },
    namespaceId: {
      type: "string",
      description: "KV namespace ID",
    },
    local: {
      type: "boolean",
      description: "Interact with local development KV store",
      default: false,
    },
    remote: {
      type: "boolean",
      description: "Interact with remote Cloudflare KV store",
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

    const targetArgs = resolveKvTargetArgs(cwd, args)
    const wranglerArgs = ["kv", "key", "delete", args.key, ...targetArgs]

    console.log(`🗑️  [flare] Deleting KV key "${args.key}"...`)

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
