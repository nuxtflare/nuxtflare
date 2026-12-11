import { spawnSync } from "node:child_process"
import { stdin, stdout } from "node:process"
import readline from "node:readline/promises"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv } from "../../utils.js"

export const deleteDb = defineCommand({
  meta: {
    name: "delete",
    description: "Delete a Cloudflare D1 database from your account",
  },
  args: {
    name: {
      type: "positional",
      description: "Name of the D1 database to delete",
      required: false,
    },
    yes: {
      type: "boolean",
      alias: "y",
      description: "Skip confirmation prompt",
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

    let dbName = args.name

    if (!dbName && stdin.isTTY) {
      const rl = readline.createInterface({ input: stdin, output: stdout })
      const answer = await rl.question("🗑️  [flare] Enter the name of the D1 database to delete: ")
      rl.close()
      dbName = answer.trim()
    }

    if (!dbName) {
      console.error("\n❌ [flare] Database name is required.")
      console.error("   Usage: nf db delete <name> [options]\n")
      process.exit(1)
    }

    if (!args.yes && stdin.isTTY) {
      const rl = readline.createInterface({ input: stdin, output: stdout })
      const answer = await rl.question(
        `\n⚠️  [flare] Are you sure you want to permanently delete D1 database "${dbName}"? (y/N): `,
      )
      rl.close()
      const confirmed = answer.trim().toLowerCase()
      if (confirmed !== "y" && confirmed !== "yes") {
        console.log("🚫 [flare] Deletion cancelled.\n")
        return
      }
    }

    await ensurePackage("wrangler", {
      cwd,
      purpose: "deleting Cloudflare D1 database",
    })
    const wrangler = getWranglerBin(cwd)

    console.log(`\n🗑️  [flare] Deleting D1 database "${dbName}" on Cloudflare...\n`)

    const wranglerArgs = ["d1", "delete", dbName]
    if (args.yes) {
      wranglerArgs.push("--skip-empty")
    }

    const result = spawnSync(wrangler, wranglerArgs, {
      cwd,
      stdio: "inherit",
      env: process.env,
      shell: process.platform === "win32",
    })

    if (result.status !== 0) {
      console.error(`\n❌ [flare] Failed to delete D1 database "${dbName}".`)
      process.exit(result.status ?? 1)
    }

    console.log(`\n✅ [flare] D1 database "${dbName}" deleted successfully!\n`)
  },
})
