import { stdin, stdout } from "node:process"
import readline from "node:readline/promises"

import { loadNuxtConfig } from "@nuxt/kit"
import { defineCommand } from "citty"
import { resolve } from "pathe"

import { getLocalDatabaseContext } from "../../../utils/local-db.js"

export const cleanCommand = defineCommand({
  meta: {
    name: "clean",
    description: "Clean/truncate all tables in local Cloudflare D1 database (reset data)",
  },
  args: {
    db: {
      type: "string",
      description: "Target database name (e.g. --db analytics) or omit for primary DB",
    },
    remote: {
      type: "boolean",
      description: "Restricted — database cleaning is blocked on production to prevent data loss",
      default: false,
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
    if (args.remote) {
      console.error(
        "❌ [flare] `nf db:clean` is restricted to local development to protect production data (Decision 15).",
      )
      process.exit(1)
    }

    if (!args.yes) {
      if (!stdin.isTTY) {
        console.error(
          "❌ [flare] Pass --yes (-y) to confirm truncating all tables in the local database.",
        )
        process.exit(1)
      }
      const rl = readline.createInterface({ input: stdin, output: stdout })
      const answer = await rl.question(
        "\n⚠️  [flare] Are you sure you want to truncate all tables in the local D1 database? (y/N): ",
      )
      rl.close()
      const confirmed = answer.trim().toLowerCase()
      if (confirmed !== "y" && confirmed !== "yes") {
        console.log("🚫 [flare] Clean cancelled.\n")
        return
      }
    }

    const cwd = resolve(process.cwd(), args.cwd)
    const nuxtConfig = await loadNuxtConfig({ cwd })

    console.log("⏳ [flare] Connecting to local D1 database...")

    let ctx
    try {
      ctx = await getLocalDatabaseContext(cwd, nuxtConfig, args.db)
    } catch (err: any) {
      console.error(`❌ [flare] ${err?.message || err}`)
      process.exit(1)
    }

    const { db, schema, sqlitePath } = ctx

    try {
      const { reset } = await import("drizzle-seed")
      console.log("⏳ [flare] Resetting tables with drizzle-seed...")
      await reset(db, schema)
      console.log(
        `✅ [flare] Local D1 database cleanly reset (0 rows across all tables): ${sqlitePath}`,
      )
    } catch (err: any) {
      console.error(`❌ [flare] Failed to reset database: ${err?.message || err}`)
      process.exit(1)
    }
  },
})
