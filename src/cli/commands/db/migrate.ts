import { spawnSync } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"

import { loadNuxtConfig } from "@nuxt/kit"
import { defineCommand } from "citty"
import { relative, resolve } from "pathe"

import {
  type DiscoveredDatabase,
  discoverDatabases,
  resolveDatabaseTarget,
} from "../../../utils/drizzle.js"
import {
  acquireMigrationLock,
  releaseMigrationLock,
  forceUnlockMigration,
  safeForceUnlockMigration,
  getMigrationLockStatus,
} from "../../../utils/migration-lock.js"
import { ensurePackage, resolveBinaryPath } from "../../../utils/pkg.js"

export const migrate = defineCommand({
  meta: {
    name: "migrate",
    description: "Apply database migrations to Cloudflare D1 (local or remote)",
  },
  args: {
    db: {
      type: "string",
      description: "Target database name (e.g. --db analytics) or omit for primary DB",
    },
    all: {
      type: "boolean",
      description: "Apply migrations to all discovered databases in sequence",
      default: false,
    },
    remote: {
      type: "boolean",
      description: "Apply migrations to remote Cloudflare D1 database (production)",
      default: false,
    },
    dryRun: {
      type: "boolean",
      description: "List pending migration statements without executing them",
      default: false,
    },
    status: {
      type: "boolean",
      description: "Show migration status and pending migrations across all discovered databases",
      default: false,
    },
    backup: {
      type: "boolean",
      description: "Create an automatic Cloudflare D1 snapshot backup before running migrations",
      default: false,
    },
    prune: {
      type: "boolean",
      description:
        "Safely drop unused auth tables when corresponding features are disabled in nuxt.config.ts",
      default: false,
    },
    lock: {
      type: "boolean",
      description: "Acquire a distributed migration lock to prevent concurrent migrations",
      default: true,
    },
    lockTtl: {
      type: "string",
      description: "TTL duration for migration lock (e.g. '10m', '5m', '300s')",
      default: "10m",
    },
    forceUnlock: {
      type: "boolean",
      description: "Force release any active migration lock before migrating",
      default: false,
    },
    force: {
      type: "boolean",
      description: "Force override active migration locks without prompt or confirmation",
      default: false,
    },
    yes: {
      type: "boolean",
      alias: "y",
      description: "Skip confirmation prompt (always enabled automatically for local D1)",
      default: false,
    },
    unlock: {
      type: "boolean",
      description: "Release migration lock for target database without running migrations",
      default: false,
    },
    waitForLock: {
      type: "string",
      description:
        "Seconds to wait and retry acquiring lock if currently held (0 to fail immediately)",
      default: "0",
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

    let execPath = resolveBinaryPath("wrangler", cwd)
    if (!execPath) {
      const ok = await ensurePackage("wrangler", {
        cwd,
        dev: true,
        purpose: "applying Cloudflare D1 migrations",
      })
      if (!ok) {
        process.exit(1)
      }
      execPath =
        resolveBinaryPath("wrangler", cwd) ||
        (process.platform === "win32" ? "wrangler.cmd" : "wrangler")
    }

    let wranglerConfigPath: string | null = null
    if (existsSync(resolve(cwd, "wrangler.jsonc"))) {
      wranglerConfigPath = resolve(cwd, "wrangler.jsonc")
    } else if (existsSync(resolve(cwd, "wrangler.json"))) {
      wranglerConfigPath = resolve(cwd, "wrangler.json")
    } else if (existsSync(resolve(cwd, ".nuxt/wrangler.json"))) {
      wranglerConfigPath = resolve(cwd, ".nuxt/wrangler.json")
    } else {
      const { generateDevWranglerConfig } = await import("../../../dev/wrangler.js")
      const buildDir = resolve(cwd, ".nuxt")
      wranglerConfigPath = await generateDevWranglerConfig(
        {
          options: {
            ...nuxtConfig,
            rootDir: cwd,
            buildDir,
          },
        } as any,
        {
          ...flareOpts,
          db: flareOpts.db ?? true,
        },
      )
    }

    // Check migration status across databases
    if (args.status) {
      console.log(`\n📊 [flare] Database Migration Status`)
      console.log(`   Working directory: ${cwd}`)
      console.log(
        `   Environment:       ${args.remote ? "☁️  Remote (Production)" : "💻 Local Development"}\n`,
      )

      const allDbs = args.all
        ? discoverDatabases(layers, flareOpts)
        : [resolveDatabaseTarget(layers, args.db, flareOpts)]
      for (const d of allDbs) {
        const migDir = d.migrationsDir
        let count = 0
        if (existsSync(migDir)) {
          const files = readdirSync(migDir).filter((f) => f.endsWith(".sql"))
          count = files.length
        }
        console.log(`📦 Database: ${d.name} [binding: ${d.binding}, dialect: ${d.dialect}]`)
        console.log(`   Migrations folder: ${relative(cwd, migDir).replace(/\\/g, "/")}`)
        console.log(`   Available SQL migrations: ${count}`)
        const lockInfo = await getMigrationLockStatus(d.binding, {
          cwd,
          remote: args.remote,
          wranglerConfigPath,
          execPath,
        })
        if (lockInfo) {
          const remainingSec = Math.max(0, Math.round((lockInfo.expiresAt - Date.now()) / 1000))
          const heartbeatSec = lockInfo.heartbeatAt
            ? Math.max(0, Math.round((Date.now() - lockInfo.heartbeatAt) / 1000))
            : null
          const hbMsg = heartbeatSec !== null ? `, last heartbeat: ${heartbeatSec}s ago` : ""
          console.log(
            `   🔒 Migration Lock: LOCKED by "${lockInfo.holder}" (expires in ${remainingSec}s${hbMsg})`,
          )
        } else {
          console.log(`   🔓 Migration Lock: UNLOCKED`)
        }
        console.log()
      }
      return
    }

    // Determine target databases
    let targets: DiscoveredDatabase[] = []
    if (args.all) {
      const allDbs = discoverDatabases(layers, flareOpts)
      targets = allDbs
      if (targets.length === 0) {
        console.error("❌ [flare] No databases found to migrate.")
        process.exit(1)
      }
    } else {
      try {
        const single = resolveDatabaseTarget(layers, args.db, flareOpts)
        targets = [single]
      } catch (err: any) {
        console.error(`❌ [flare] ${err.message}`)
        process.exit(1)
      }
    }

    // Standalone unlock without migrating
    if (args.unlock) {
      console.log(`\n🔓 [flare] Releasing Migration Lock(s)`)
      console.log(
        `   Environment: ${args.remote ? "☁️  Remote (Production)" : "💻 Local Development"}\n`,
      )
      for (const target of targets) {
        const unlockRes = await safeForceUnlockMigration(target.binding, {
          cwd,
          remote: args.remote,
          forceConfirmed: args.force,
          wranglerConfigPath,
          execPath,
        })
        if (unlockRes.unlocked) {
          console.log(`✅ [flare] Migration lock released for "${target.binding}".`)
        } else {
          console.error(`❌ [flare] Cannot unlock "${target.binding}":`)
          console.error(`   ${unlockRes.error}`)
          process.exit(1)
        }
      }
      return
    }

    const migrationResults: Array<{
      name: string
      binding: string
      dialect: string
      status: "success" | "failed" | "skipped"
      message?: string
    }> = []

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i]!
      const dbName = target.binding

      if (targets.length > 1) {
        console.log(
          `\n📦 [flare] (${i + 1}/${targets.length}) Database "${target.name}" [${dbName}] (${target.dialect})...`,
        )
      }

      if (target.dialect !== "sqlite") {
        const migDir = target.migrationsDir
        let count = 0
        if (existsSync(migDir)) {
          count = readdirSync(migDir).filter((f) => f.endsWith(".sql")).length
        }
        if (args.dryRun) {
          console.log(
            `🔍 [flare] Dry-run preview for ${target.dialect.toUpperCase()} database "${dbName}": ${count} migration(s) found in ${migDir}.`,
          )
        } else {
          console.log(
            `ℹ️  [flare] Hyperdrive / ${target.dialect.toUpperCase()} database "${dbName}": ${count} migration(s) ready.`,
          )
        }
        migrationResults.push({
          name: target.name,
          binding: dbName,
          dialect: target.dialect,
          status: "success",
          message: `${count} migration(s) ready`,
        })
        continue
      }

      if (args.dryRun) {
        console.log(
          `🔍 [flare] Dry-run preview for D1 database "${dbName}" (${args.remote ? "remote" : "local dev"})...`,
        )
      } else {
        console.log(
          `⚡ [flare] Applying migrations to D1 database "${dbName}" (${args.remote ? "remote" : "local dev"})...`,
        )
      }

      // Distributed Migration Lock acquisition
      let lockToken: string | null = null
      if (args.lock && !args.dryRun) {
        let lockRes = await acquireMigrationLock(dbName, {
          cwd,
          ttl: args.lockTtl,
          remote: args.remote,
          forceUnlock: args.forceUnlock,
          forceConfirmed: args.force,
          wranglerConfigPath,
          execPath,
        })

        const waitForLockSec = Number(args.waitForLock) || 0
        if (!lockRes.acquired && waitForLockSec > 0) {
          console.log(
            `⏳ [flare] Database "${dbName}" migration is locked. Waiting up to ${waitForLockSec}s for lock release...`,
          )
          const deadline = Date.now() + waitForLockSec * 1000
          while (!lockRes.acquired && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 1000))
            lockRes = await acquireMigrationLock(dbName, {
              cwd,
              ttl: args.lockTtl,
              remote: args.remote,
              forceConfirmed: args.force,
              wranglerConfigPath,
              execPath,
            })
          }
        }

        if (!lockRes.acquired) {
          console.error(`\n❌ [flare] Cannot run migrations on database "${dbName}":`)
          console.error(`   ${lockRes.error}`)
          console.error(
            `   Use --force-unlock (with --force if active) or --no-lock to bypass locking.\n`,
          )
          migrationResults.push({
            name: target.name,
            binding: dbName,
            dialect: target.dialect,
            status: "failed",
            message: "Migration lock held by another process",
          })
          process.exit(1)
        }

        lockToken = lockRes.lock?.token || null
        console.log(
          `🔒 [flare] Migration lock acquired for "${dbName}" (lease: ${args.lockTtl}, heartbeat active).`,
        )
      }

      // Safety Snapshot / Backup before executing remote migrations
      if (args.backup && args.remote && !args.dryRun) {
        console.log(
          `🛡️  [flare] Creating automatic snapshot backup of remote D1 database "${dbName}"...`,
        )
        const backupArgs = ["d1", "backup", "create", dbName]
        if (wranglerConfigPath) backupArgs.push("-c", wranglerConfigPath)
        const backupRes = spawnSync(execPath, backupArgs, {
          cwd,
          stdio: "inherit",
          shell: process.platform === "win32",
        })
        if (backupRes.status === 0) {
          console.log(`✅ [flare] Backup created successfully prior to migration.`)
        } else {
          console.warn(
            `⚠️ [flare] Backup command exited with code ${backupRes.status}. Continuing...`,
          )
        }
      }

      const wranglerArgs = ["d1", "migrations", "apply", dbName]

      if (wranglerConfigPath) {
        wranglerArgs.push("-c", wranglerConfigPath)
      }

      if (args.dryRun) {
        wranglerArgs.push("--dry-run")
      }

      if (args.remote) {
        wranglerArgs.push("--remote")
      } else {
        wranglerArgs.push("--local", "--persist-to", resolve(cwd, ".wrangler/state"))
      }

      console.log(`🚀 [flare] Running: wrangler ${wranglerArgs.join(" ")}`)
      let result: any
      try {
        const nonInteractive = !args.remote || Boolean(args.yes)
        result = spawnSync(execPath, wranglerArgs, {
          cwd,
          stdio: "inherit",
          shell: process.platform === "win32", // .cmd files require shell:true on Windows
          env: nonInteractive ? { ...process.env, CI: "true" } : process.env,
        })
      } finally {
        if (lockToken) {
          await releaseMigrationLock(dbName, lockToken, {
            cwd,
            remote: args.remote,
            wranglerConfigPath,
            execPath,
          })
          console.log(`🔓 [flare] Migration lock released for "${dbName}".`)
        }
      }
      if (result.status !== 0) {
        console.error(`❌ [flare] Migration failed for database "${dbName}".`)
        migrationResults.push({
          name: target.name,
          binding: dbName,
          dialect: target.dialect,
          status: "failed",
          message: `wrangler exited with code ${result.status}`,
        })
        if (targets.length > 1) {
          console.log(
            `\n⚠️  [flare] Stopping multi-database migration sequence due to failure in "${dbName}".`,
          )
        }
        process.exit(result.status ?? 1)
      }

      migrationResults.push({
        name: target.name,
        binding: dbName,
        dialect: target.dialect,
        status: "success",
      })
      console.log(`✅ [flare] Migrations for "${dbName}" applied successfully!`)
    }

    if (targets.length > 1) {
      console.log(`\n🎉 [flare] All ${targets.length} database(s) processed successfully!`)
      for (const r of migrationResults) {
        console.log(
          `  ✓ ${r.name} [${r.binding}, ${r.dialect}]: ${r.status.toUpperCase()}${r.message ? ` (${r.message})` : ""}`,
        )
      }
    }

    if (args.prune) {
      console.log(
        `\nℹ️  [flare] Schemas are dev-owned in flare/db/schema/ — use \`drizzle-kit\` migrations to drop unused tables.`,
      )
    }
  },
})
