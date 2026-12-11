import { spawnSync } from "node:child_process"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv, resolveKvTargetArgs } from "./helpers.js"

export const get = defineCommand({
  meta: {
    name: "get",
    description: "Get the value of a key in Cloudflare KV",
  },
  args: {
    key: {
      type: "positional",
      description: "Key name to retrieve",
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
    text: {
      type: "boolean",
      description: "Decode value as plain text",
      default: true,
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
    const wranglerArgs = ["kv", "key", "get", args.key, ...targetArgs]

    if (args.text) {
      wranglerArgs.push("--text")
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
