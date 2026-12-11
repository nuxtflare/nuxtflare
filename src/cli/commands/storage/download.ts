import { spawnSync } from "node:child_process"

import { defineCommand } from "citty"
import { basename, resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv, resolveStorageBucket } from "./helpers.js"

export const download = defineCommand({
  meta: {
    name: "download",
    description: "Download an object from Cloudflare R2 / Storage to a local file",
  },
  args: {
    key: {
      type: "positional",
      description: "Remote storage key to download",
      required: true,
    },
    file: {
      type: "positional",
      description: "Destination local file path (defaults to key basename)",
      required: false,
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

    const destinationFile = resolve(cwd, args.file || basename(args.key))

    await ensurePackage("wrangler", {
      cwd,
      purpose: "managing Cloudflare R2 / Storage",
    })
    const wrangler = getWranglerBin(cwd)
    const bucket = resolveStorageBucket(cwd, args)

    console.log(`⬇️  [flare] Downloading "${bucket}/${args.key}" to "${destinationFile}"...`)

    const wranglerArgs = ["r2", "object", "get", `${bucket}/${args.key}`, "--file", destinationFile]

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
