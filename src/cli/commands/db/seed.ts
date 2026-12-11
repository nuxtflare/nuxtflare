import { loadNuxtConfig } from "@nuxt/kit"
import { defineCommand } from "citty"
import { resolve } from "pathe"

import { getJiti, getLocalDatabaseContext } from "../../../utils/local-db.js"

export const seedCommand = defineCommand({
  meta: {
    name: "seed",
    description: "Seed local Cloudflare D1 database with mock data or custom seed script",
  },
  args: {
    db: {
      type: "string",
      description: "Target database name (e.g. --db analytics) or omit for primary DB",
    },
    clean: {
      type: "boolean",
      description: "Clean/truncate existing records before seeding",
      default: false,
    },
    reset: {
      type: "boolean",
      description: "Alias for --clean",
      default: false,
    },
    count: {
      type: "string",
      description: "Number of mock rows to generate per table (defaults to 10)",
      default: "10",
    },
    seedNumber: {
      type: "string",
      description: "Optional deterministic seed number for reproducible data",
    },
    remote: {
      type: "boolean",
      description: "Restricted — seeding is blocked on production to prevent data loss",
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
        "❌ [flare] `nf db:seed` is restricted to local development to protect production data (Decision 15).",
      )
      process.exit(1)
    }

    const cwd = resolve(process.cwd(), args.cwd)
    const nuxtConfig = await loadNuxtConfig({ cwd })

    console.log("🌱 [flare] Preparing database for seeding...")

    let ctx
    try {
      ctx = await getLocalDatabaseContext(cwd, nuxtConfig, args.db)
    } catch (err: any) {
      console.error(`❌ [flare] ${err?.message || err}`)
      process.exit(1)
    }

    const { db, schema, customSeedPath, sqlitePath } = ctx
    const { reset, seed } = await import("drizzle-seed")
    const shouldClean = Boolean(args.clean || args.reset)

    if (shouldClean) {
      console.log("⏳ [flare] Resetting existing records...")
      await reset(db, schema)
      console.log("✔ [flare] Existing tables cleanly truncated.")
    }

    // 1. Run custom seed script if present (e.g. db/seed.ts)
    if (customSeedPath) {
      console.log(`🚀 [flare] Running custom seed script: ${customSeedPath}`)
      try {
        const jiti = await getJiti(cwd)
        const userSeed = await jiti.import(customSeedPath)
        const seedFn = userSeed.default || userSeed.seed || userSeed

        if (typeof seedFn === "function") {
          await seedFn({ db, schema, seed, reset })
          console.log("✅ [flare] Custom seed script completed successfully!")
          return
        } else {
          console.log(
            "ℹ [flare] Custom seed script does not export a default function. Falling back to drizzle-seed.",
          )
        }
      } catch (err: any) {
        console.error(`❌ [flare] Error running custom seed script: ${err?.message || err}`)
        process.exit(1)
      }
    }

    // 2. Automatic schema-aware seeding with drizzle-seed
    const count = parseInt(args.count || "10", 10)
    const seedNumber = args.seedNumber ? parseInt(args.seedNumber, 10) : undefined

    console.log(`🌱 [flare] Generating mock data with drizzle-seed (${count} rows per table)...`)
    try {
      await seed(db, schema, {
        count,
        seed: seedNumber,
      })
      console.log(`✅ [flare] Successfully seeded local D1 database: ${sqlitePath}`)
    } catch (err: any) {
      const causeMsg = err?.cause?.message ? ` (${err.cause.message})` : ""
      console.error(`❌ [flare] Error during drizzle-seed: ${err?.message || err}${causeMsg}`)
      if (String(err?.cause?.message || err?.message || "").includes("UNIQUE constraint")) {
        console.error(
          "💡 [flare] Table already contains seeded rows. Re-run with `--clean` to reset tables first, or pass `--seedNumber <n>`.",
        )
      }
      process.exit(1)
    }
  },
})
