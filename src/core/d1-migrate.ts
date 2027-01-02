import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs"

import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"
import { resolve } from "pathe"

import type { FlareOptions } from "../types"
import { discoverDatabases } from "../utils/drizzle"
import { applyD1Migrations } from "../utils/local-db"

function hasMigrationFiles(dir: string): boolean {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return false
  return readdirSync(dir).some((entry) => {
    if (entry.endsWith(".sql")) return true
    const full = resolve(dir, entry)
    return statSync(full).isDirectory() && existsSync(resolve(full, "migration.sql"))
  })
}

export async function setupD1Migrate(
  options: FlareOptions,
  nuxt: Nuxt,
  _resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const isDrizzle = Boolean(options.db || options.d1)
  // Auto-migrate local Cloudflare D1 in development (production migrations run via CLI `nf db migrate`)
  if (nuxt.options.dev && isDrizzle) {
    const dbOption = typeof options.db === "object" ? options.db : {}
    const shouldAutoMigrate = (dbOption as any).autoMigrate !== false

    if (shouldAutoMigrate) {
      nuxt.hook("ready", () => {
        const configPath = resolve(nuxt.options.buildDir, "wrangler.json")
        const ok = applyD1Migrations(nuxt.options.rootDir, {
          wranglerConfigPath: configPath,
          remote: false,
          label: "Dev auto-check",
        })
        if (!ok) {
          logger.error(
            "[flare] Local D1 auto-migration failed! Check the wrangler error above and run `nf db migrate` (or fix your migration) before continuing.",
          )
        }
      })
    }
  }

  // Copy all discovered SQLite D1 migrations into `.output/server/flare/db/migrations` at build time
  // so `.output/` is completely self-contained (works across Nuxt layers, CI artifacts, and `wrangler deploy`).
  if (!nuxt.options.dev && isDrizzle) {
    nuxt.hook("nitro:init", (nitro: any) => {
      nitro.hooks.hook("compiled", () => {
        const serverDir = nitro.options?.output?.serverDir
        if (!serverDir) return

        const layers = (nuxt.options as any)._layers || [
          { cwd: nuxt.options.rootDir, config: nuxt.options },
        ]
        const allDbs = discoverDatabases(layers, options).filter((db) => db.dialect === "sqlite")
        if (allDbs.length === 0) return

        const copiedByBinding = new Map<string, string>()

        for (const db of allDbs) {
          const relTarget = db.isPrimary ? "flare/db/migrations" : `flare/db/migrations/${db.name}`
          const targetDir = resolve(serverDir, relTarget)

          // Collect migration directories from all layers (base layers first, app layer last)
          const sourceDirs: string[] = []
          if (hasMigrationFiles(db.migrationsDir)) {
            sourceDirs.push(db.migrationsDir)
          }
          for (const layer of [...layers].reverse()) {
            const layerDir = layer?.cwd
            if (!layerDir) continue
            const candidate = db.isPrimary
              ? resolve(layerDir, "flare/db/migrations")
              : resolve(layerDir, `flare/db/migrations/${db.name}`)
            if (hasMigrationFiles(candidate) && !sourceDirs.includes(candidate)) {
              sourceDirs.push(candidate)
            }
          }

          if (sourceDirs.length === 0) continue

          mkdirSync(targetDir, { recursive: true })
          for (const srcDir of sourceDirs) {
            cpSync(srcDir, targetDir, { recursive: true, force: true })
          }
          copiedByBinding.set(db.binding, relTarget)
        }

        if (copiedByBinding.size === 0) return

        const wranglerPath = resolve(serverDir, "wrangler.json")
        if (existsSync(wranglerPath)) {
          try {
            const config = JSON.parse(readFileSync(wranglerPath, "utf8"))
            let changed = false
            if (Array.isArray(config.d1_databases)) {
              for (const d1 of config.d1_databases) {
                const relTarget = copiedByBinding.get(d1.binding)
                if (!relTarget) continue
                const expectedPattern = `${relTarget}/*/migration.sql`
                if (d1.migrations_dir !== relTarget || d1.migrations_pattern !== expectedPattern) {
                  d1.migrations_dir = relTarget
                  d1.migrations_pattern = expectedPattern
                  changed = true
                }
              }
            }
            if (changed) {
              writeFileSync(wranglerPath, JSON.stringify(config, null, 2), "utf8")
            }
          } catch (err: any) {
            logger.warn(
              `[flare] Could not update migrations_dir in .output/server/wrangler.json: ${err?.message || err}`,
            )
          }
        }

        logger.info(
          `[flare] Bundled D1 migrations for ${Array.from(copiedByBinding.keys()).join(", ")} into .output/server/`,
        )
      })
    })
  }
}
