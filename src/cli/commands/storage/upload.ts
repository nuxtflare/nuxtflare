import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"

import { defineCommand } from "citty"
import { basename, resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv, resolveStorageBucket } from "./helpers.js"

export const upload = defineCommand({
  meta: {
    name: "upload",
    description: "Upload a local file to Cloudflare R2 / Storage",
  },
  args: {
    file: {
      type: "positional",
      description: "Path to local file to upload",
      required: true,
    },
    key: {
      type: "positional",
      description: "Destination key in storage (defaults to filename)",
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

    const localFilePath = resolve(cwd, args.file)
    if (!existsSync(localFilePath)) {
      console.error(`❌ [flare] File not found: ${localFilePath}`)
      process.exit(1)
    }

    const destinationKey = args.key || basename(localFilePath)

    await ensurePackage("wrangler", {
      cwd,
      purpose: "managing Cloudflare R2 / Storage",
    })
    const wrangler = getWranglerBin(cwd)
    const bucket = resolveStorageBucket(cwd, args)

    console.log(`⬆️  [flare] Uploading "${args.file}" to "${bucket}/${destinationKey}"...`)

    const wranglerArgs = [
      "r2",
      "object",
      "put",
      `${bucket}/${destinationKey}`,
      "--file",
      localFilePath,
    ]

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
