import { spawnSync } from "node:child_process"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv } from "../../utils.js"

export const list = defineCommand({
  meta: {
    name: "list",
    description: "List all Cloudflare D1 databases in your account with their UUIDs",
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
      purpose: "listing Cloudflare D1 databases",
    })
    const wrangler = getWranglerBin(cwd)

    console.log("🔍 [flare] Fetching D1 databases from Cloudflare...\n")

    const wranglerArgs = ["d1", "list"]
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
      console.error(
        "\n❌ [flare] Failed to list D1 databases. Make sure you are logged in (`nf login`) or have CLOUDFLARE_API_TOKEN set in .env.",
      )
      process.exit(result.status ?? 1)
    }

    if (!args.json) {
      console.log("\n💡 [flare] Tip: Copy the database `uuid` above into your `.env`:")
      console.log("   FLARE_DB_ID=<uuid>         # for production (`nf deploy`)")
      console.log("   FLARE_PREVIEW_DB_ID=<uuid> # for preview (`nf deploy --preview`)\n")
    }
  },
})
