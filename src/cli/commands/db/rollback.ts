import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { stdin, stdout } from "node:process"
import readline from "node:readline/promises"

import { loadNuxtConfig } from "@nuxt/kit"
import { defineCommand } from "citty"
import { resolve } from "pathe"

import { ensurePackage } from "../../../utils/pkg.js"
import { getWranglerBin, loadDotEnv } from "../../utils.js"

export const rollback = defineCommand({
  meta: {
    name: "rollback",
    description: "Restore a Cloudflare D1 database snapshot from a previous backup",
  },
  args: {
    name: {
      type: "positional",
      description: "Name or binding of the D1 database (defaults to DB)",
      required: false,
    },
    backupId: {
      type: "string",
      description:
        "Specific backup ID to restore (if omitted, interactive or lists available backups)",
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

    const nuxtConfig = await loadNuxtConfig({ cwd }).catch(() => ({}) as any)
    const flareOpts = (nuxtConfig as any)?.flare || {}
    const dbOpts = typeof flareOpts.db === "object" ? flareOpts.db : {}
    const dbName = args.name || dbOpts.binding || process.env.FLARE_DB_BINDING || "DB"

    await ensurePackage("wrangler", {
      cwd,
      purpose: "restoring Cloudflare D1 backup",
    })
    const wrangler = getWranglerBin(cwd)

    let wranglerConfigPath: string | null = null
    if (existsSync(resolve(cwd, "wrangler.jsonc"))) {
      wranglerConfigPath = resolve(cwd, "wrangler.jsonc")
    } else if (existsSync(resolve(cwd, "wrangler.json"))) {
      wranglerConfigPath = resolve(cwd, "wrangler.json")
    }

    let backupId = args.backupId

    if (!backupId) {
      console.log(`\n📋 [flare] Fetching existing backups for D1 database "${dbName}"...\n`)
      const listArgs = ["d1", "backup", "list", dbName]
      if (wranglerConfigPath) listArgs.push("-c", wranglerConfigPath)

      const listRes = spawnSync(wrangler, listArgs, {
        cwd,
        stdio: "inherit",
        shell: process.platform === "win32",
      })

      if (listRes.status !== 0) {
        console.error(`\n❌ [flare] Failed to list backups for database "${dbName}".`)
        process.exit(listRes.status ?? 1)
      }

      if (stdin.isTTY) {
        const rl = readline.createInterface({ input: stdin, output: stdout })
        const answer = await rl.question("\n🔄 Enter the Backup ID to restore: ")
        rl.close()
        backupId = answer.trim()
      }
    }

    if (!backupId) {
      console.error("\n❌ [flare] A backup ID is required to perform a rollback.")
      console.error("   Usage: nf db rollback [name] --backup-id <id>\n")
      process.exit(1)
    }

    console.log(
      `\n⚠️  [flare] Restoring D1 database "${dbName}" to backup snapshot: ${backupId}...`,
    )

    const restoreArgs = ["d1", "backup", "restore", dbName, backupId]
    if (wranglerConfigPath) restoreArgs.push("-c", wranglerConfigPath)

    const restoreRes = spawnSync(wrangler, restoreArgs, {
      cwd,
      stdio: "inherit",
      shell: process.platform === "win32",
    })

    if (restoreRes.status !== 0) {
      console.error(`\n❌ [flare] Rollback failed. Please check your permissions and try again.`)
      process.exit(restoreRes.status ?? 1)
    }

    console.log(
      `\n✅ [flare] D1 database "${dbName}" successfully restored to snapshot ${backupId}!\n`,
    )
  },
})
