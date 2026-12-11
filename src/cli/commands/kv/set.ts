import { spawnSync } from "node:child_process"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv, resolveKvTargetArgs } from "./helpers.js"

export const set = defineCommand({
  meta: {
    name: "set",
    description: "Set the value of a key in Cloudflare KV",
  },
  args: {
    key: {
      type: "positional",
      description: "Key name to store",
      required: true,
    },
    value: {
      type: "positional",
      description: "Value to store",
      required: true,
    },
    ttl: {
      type: "string",
      description: "Time to live in seconds (minimum 60 seconds)",
    },
    expiration: {
      type: "string",
      description: "Expiration timestamp (seconds since Unix epoch)",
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
    const wranglerArgs = ["kv", "key", "put", args.key, args.value, ...targetArgs]

    if (args.ttl) {
      wranglerArgs.push("--ttl", args.ttl)
    }
    if (args.expiration) {
      wranglerArgs.push("--expiration", args.expiration)
    }

    console.log(`⚡ [flare] Setting KV key "${args.key}"...`)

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
