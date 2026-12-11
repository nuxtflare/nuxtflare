import { spawnSync } from "node:child_process"
import { stdin, stdout } from "node:process"
import readline from "node:readline/promises"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv } from "../../utils.js"

export const create = defineCommand({
  meta: {
    name: "create",
    description: "Create a new Cloudflare D1 database in your account",
  },
  args: {
    name: {
      type: "positional",
      description: "Name of the new D1 database (e.g. my-app-prod or my-app-preview)",
      required: false,
    },
    location: {
      type: "string",
      description: "Primary location for the database (wnam, enam, weur, eeur, apac, oc)",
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

    let dbName = args.name

    if (!dbName && stdin.isTTY) {
      const rl = readline.createInterface({ input: stdin, output: stdout })
      const answer = await rl.question("🗄️  [flare] Enter a name for the new D1 database: ")
      rl.close()
      dbName = answer.trim()
    }

    if (!dbName) {
      console.error("\n❌ [flare] Database name is required.")
      console.error("   Usage: nf db create <name> [options]")
      console.error("   Example: nf db create my-app-prod\n")
      process.exit(1)
    }

    await ensurePackage("wrangler", {
      cwd,
      purpose: "creating Cloudflare D1 database",
    })
    const wrangler = getWranglerBin(cwd)

    console.log(`\n⚡ [flare] Creating D1 database "${dbName}" on Cloudflare...\n`)

    const wranglerArgs = ["d1", "create", dbName]
    if (args.location) {
      wranglerArgs.push("--location", args.location)
    }

    const result = spawnSync(wrangler, wranglerArgs, {
      cwd,
      stdio: "inherit",
      env: process.env,
      shell: process.platform === "win32",
    })

    if (result.status !== 0) {
      console.error(`\n❌ [flare] Failed to create D1 database "${dbName}".`)
      process.exit(result.status ?? 1)
    }

    console.log(`\n🎉 [flare] D1 database "${dbName}" created successfully!`)
    console.log("   Copy the `database_id` UUID from the output above and add it to your `.env`:")
    console.log("   FLARE_DB_ID=<database_id>\n")
  },
})
