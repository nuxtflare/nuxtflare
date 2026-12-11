import { existsSync } from "node:fs"

import { loadNuxtConfig } from "@nuxt/kit"
import { defineCommand } from "citty"
import { resolve } from "pathe"

import { discoverDatabases, resolveDatabaseTarget } from "../../../utils/drizzle.js"
import { findLocalD1Database } from "../../../utils/local-db.js"
import { computeSchemaDiff } from "../../../utils/schema-diff.js"

export const diff = defineCommand({
  meta: {
    name: "diff",
    description: "Detect schema drift between Drizzle definitions and the physical database",
  },
  args: {
    db: {
      type: "string",
      description: "Target database name (e.g. --db analytics) or omit for primary DB",
    },
    all: {
      type: "boolean",
      description: "Compare schema diff across all discovered databases",
      default: false,
    },
    failOnDrift: {
      type: "boolean",
      description: "Exit with code 1 if schema drift (missing tables) is detected",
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
    const nuxtConfig = await loadNuxtConfig({ cwd })
    const flareOpts = (nuxtConfig as any).flare || {}
    const layers = nuxtConfig._layers || [{ cwd, config: nuxtConfig }]

    const allDbs = discoverDatabases(layers, flareOpts)
    let targets = allDbs

    if (!args.all && args.db) {
      try {
        const target = resolveDatabaseTarget(layers, args.db, flareOpts)
        targets = [target]
      } catch (err: any) {
        console.error(`❌ [flare] ${err.message}`)
        process.exit(1)
      }
    } else if (!args.all) {
      const primary = allDbs.find((d) => d.isPrimary) || allDbs[0]
      if (primary) {
        targets = [primary]
      }
    }

    const sqlitePath = findLocalD1Database(cwd)

    console.log(`\n🔍 [flare] Running Schema Diff & Drift Detection`)
    console.log(`   Working directory: ${cwd}`)
    console.log(`   Local DB file:    ${sqlitePath ? sqlitePath : "(none found)"}\n`)

    let totalMissing = 0
    let totalExtra = 0
    let totalMatching = 0

    for (const target of targets) {
      const diffResult = await computeSchemaDiff({
        database: target,
        sqlitePath,
        flareConfig: flareOpts,
      })

      console.log(
        `📦 Database: ${target.name} [binding: ${target.binding}, dialect: ${target.dialect}]`,
      )

      if (!diffResult.hasLocalDb) {
        console.log(`   ℹ️  No physical local database found to compare against.`)
        console.log(
          `   ℹ️  Expected tables defined in schema (${diffResult.expectedTables.length}): ${diffResult.expectedTables.join(", ") || "(none)"}\n`,
        )
        continue
      }

      totalMissing += diffResult.missingTables.length
      totalExtra += diffResult.extraTables.length
      totalMatching += diffResult.matchingTables.length

      if (diffResult.matchingTables.length > 0) {
        console.log(
          `   ✅ In Sync (${diffResult.matchingTables.length}): ${diffResult.matchingTables.join(", ")}`,
        )
      }

      if (diffResult.missingTables.length > 0) {
        console.log(
          `   ❌ Missing in DB (${diffResult.missingTables.length}): ${diffResult.missingTables.join(", ")}`,
        )
        console.log(
          `      ↳ Action: Run \`nf db migrate\` or \`nf db push\` to create missing tables.`,
        )
      }

      if (diffResult.extraTables.length > 0) {
        console.log(
          `   ⚠️  Unmanaged in schema (${diffResult.extraTables.length}): ${diffResult.extraTables.join(", ")}`,
        )
      }

      if (!diffResult.hasDrift && diffResult.extraTables.length === 0) {
        console.log(`   ✨ Fully synchronized! No schema drift detected.`)
      }

      console.log()
    }

    if (totalMissing > 0 && args.failOnDrift) {
      console.error(
        `❌ [flare] Schema drift detected: ${totalMissing} table(s) missing from database.`,
      )
      process.exit(1)
    }
  },
})
