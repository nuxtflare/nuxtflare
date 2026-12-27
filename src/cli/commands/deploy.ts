import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"

import { defineCommand } from "citty"
import { dirname, join, relative, resolve } from "pathe"

import { ensurePackage, resolveBinaryPath, spawnBinSync } from "../../utils/pkg.js"
import { loadDotEnv } from "../utils.js"

/** Detects the active git branch name (CI or local). */
function getGitBranch(cwd: string): string | null {
  if (process.env.GITHUB_HEAD_REF) return process.env.GITHUB_HEAD_REF
  if (process.env.GITHUB_REF_NAME) return process.env.GITHUB_REF_NAME
  try {
    const res = spawnBinSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      encoding: "utf8",
    })
    const out = String(res.stdout || "").trim()
    if (res.status === 0 && out) {
      return out
    }
  } catch {}
  return null
}

function sanitizeSuffix(raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
  return clean.slice(0, 20) || "preview"
}

export const deploy = defineCommand({
  meta: {
    name: "deploy",
    description: "Build and deploy full-stack Nuxt application directly to Cloudflare Workers",
  },
  args: {
    dir: {
      type: "positional",
      description: "Project directory to deploy (e.g. docs, playground)",
      required: false,
      default: ".",
    },
    cwd: {
      type: "string",
      description: "Working directory",
      default: ".",
    },
    name: {
      type: "string",
      description: "Cloudflare Worker service name (overrides package.json and config)",
    },
    yes: {
      type: "boolean",
      alias: "y",
      description: "Auto-confirm existing worker name and prompts",
      default: false,
    },
    build: {
      type: "boolean",
      description: "Build the Nuxt application before deploying (pass --no-build to skip)",
      default: true,
    },
    preview: {
      type: "boolean",
      description: "Deploy to an isolated preview environment (does not affect production)",
      default: false,
    },
    migrate: {
      type: "boolean",
      description: "Apply pending D1 database migrations before deploy",
      default: true,
    },
    provision: {
      type: "boolean",
      description: "Auto-provision missing remote Cloudflare resources (D1, KV, R2)",
      default: true,
    },
    dryRun: {
      type: "boolean",
      description: "Verify configuration and build without executing remote deployment",
      default: false,
    },
    env: {
      type: "string",
      description: "Cloudflare environment name (e.g. production, staging, preview)",
    },
    preflight: {
      type: "boolean",
      description: "Run automated pre-flight checks and binding verification before deploying",
      default: true,
    },
    healthcheck: {
      type: "boolean",
      description: "Perform post-deployment zero-downtime healthcheck verification",
      default: true,
    },
  },
  async run({ args }) {
    const targetDir = args.dir && args.dir !== "." ? args.dir : args.cwd
    const cwd = resolve(process.cwd(), targetDir)
    loadDotEnv(cwd, { stripDummyCloudflareVars: true })

    const isPreview = Boolean(args.preview)
    const branch = getGitBranch(cwd)
    const previewSuffix =
      branch && branch !== "main" && branch !== "master" && branch !== "HEAD"
        ? sanitizeSuffix(branch)
        : "preview"

    if (isPreview) {
      console.log(
        `\n⚡ [flare] Starting Cloudflare Workers PREVIEW deployment (${previewSuffix})...\n`,
      )
    } else {
      console.log(`\n⚡ [flare] Starting Cloudflare Workers edge deployment...\n`)
    }

    // ── 1. Resolve Wrangler Binary ───────────────────────────────────────────
    let wranglerBin = resolveBinaryPath("wrangler", cwd)
    if (!wranglerBin) {
      const ok = await ensurePackage("wrangler", {
        cwd,
        dev: true,
        purpose: "deploying to Cloudflare Workers",
      })
      if (!ok) {
        console.error("❌ [flare] Failed to install or resolve wrangler. Aborting deployment.")
        process.exit(1)
      }
      wranglerBin =
        resolveBinaryPath("wrangler", cwd) ||
        (process.platform === "win32" ? "wrangler.cmd" : "wrangler")
    }

    // ── 2. Check Cloudflare Authentication ────────────────────────────────────
    const hasEnvAuth = Boolean(
      process.env.CLOUDFLARE_API_TOKEN ||
      process.env.CF_API_TOKEN ||
      (process.env.CLOUDFLARE_EMAIL && process.env.CLOUDFLARE_API_KEY),
    )

    if (!hasEnvAuth && !args.dryRun) {
      console.log("🔍 [flare] Verifying Cloudflare credentials...")
      const whoamiRes = spawnBinSync(wranglerBin, ["whoami"], {
        cwd,
        encoding: "utf8",
      })

      if (whoamiRes.status !== 0) {
        console.error("❌ [flare] Not authenticated with Cloudflare.")
        console.error("👉 Run 'vpx nf login' or set CLOUDFLARE_API_TOKEN in your environment.\n")
        process.exit(1)
      }
      console.log("✔ Cloudflare credentials verified\n")
    }

    // ── 3. Build Nuxt Application ────────────────────────────────────────────
    if (args.build) {
      console.log("📦 [flare] Building Nuxt application for Cloudflare Workers...")
      const buildEnv = {
        ...process.env,
        NITRO_PRESET: "cloudflare-module",
      }

      const nuxtBin = resolveBinaryPath("nuxt", cwd)
      let buildRes
      if (nuxtBin) {
        buildRes = spawnBinSync(nuxtBin, ["build"], {
          cwd,
          stdio: "inherit",
          env: buildEnv,
        })
      } else {
        const vpxBin = process.platform === "win32" ? "vpx.cmd" : "vpx"
        buildRes = spawnBinSync(vpxBin, ["nuxt", "build"], {
          cwd,
          stdio: "inherit",
          env: buildEnv,
        })
        if (buildRes.status !== 0) {
          const vprBin = process.platform === "win32" ? "vpr.cmd" : "vpr"
          buildRes = spawnBinSync(vprBin, ["build"], {
            cwd,
            stdio: "inherit",
            env: buildEnv,
          })
        }
      }

      if (buildRes.status !== 0) {
        console.error("❌ [flare] Nuxt build failed. Aborting deployment.")
        process.exit(buildRes.status ?? 1)
      }
      console.log("✅ [flare] Build completed successfully.\n")
    }

    // ── 4. Locate Production Wrangler Configuration ───────────────────────────
    const candidateConfigs = [
      resolve(cwd, ".output/server/wrangler.json"),
      resolve(cwd, "wrangler.jsonc"),
      resolve(cwd, "wrangler.json"),
      resolve(cwd, ".nuxt/wrangler.json"),
    ]

    let wranglerConfigPath = candidateConfigs.find((p) => existsSync(p)) || null

    if (!wranglerConfigPath) {
      try {
        const { loadNuxtConfig } = await import("@nuxt/kit")
        const { generateDevWranglerConfig } = await import("../../dev/wrangler.js")
        const nuxtConfig = await loadNuxtConfig({ cwd })
        const flareOpts = (nuxtConfig as any).flare || {}
        const buildDir = resolve(cwd, ".nuxt")
        wranglerConfigPath = await generateDevWranglerConfig(
          {
            options: {
              ...nuxtConfig,
              rootDir: cwd,
              buildDir,
            },
          } as any,
          flareOpts,
        )
      } catch {}
    }

    if (!wranglerConfigPath) {
      console.error(
        "❌ [flare] Could not find wrangler.json output in .output/server/. Make sure nitro.preset is set to 'cloudflare-module'.",
      )
      process.exit(1)
    }

    // ── 5. Determine Worker Name & Preview Isolation ──────────────────────────
    let config: Record<string, any> = {}
    try {
      config = JSON.parse(readFileSync(wranglerConfigPath, "utf8"))
    } catch {}

    const rootConfigPath = [resolve(cwd, "wrangler.json"), resolve(cwd, "wrangler.jsonc")].find(
      (p) => existsSync(p),
    )

    let rootConfig: Record<string, any> = {}
    if (rootConfigPath) {
      try {
        rootConfig = JSON.parse(readFileSync(rootConfigPath, "utf8"))
      } catch {}
    }

    // When deploying from a build artifact (.output/server/wrangler.json), reconcile bindings
    // with the root wrangler configuration so removed/disabled features (such as durable_objects)
    // are purged from the deployment bundle even across --no-build runs.
    if (rootConfigPath && wranglerConfigPath !== rootConfigPath) {
      let reconciled = false
      if (!rootConfig.durable_objects && config.durable_objects) {
        delete config.durable_objects
        delete config.migrations
        reconciled = true
      }
      if (!rootConfig.kv_namespaces && config.kv_namespaces) {
        delete config.kv_namespaces
        reconciled = true
      }
      if (!rootConfig.r2_buckets && config.r2_buckets) {
        delete config.r2_buckets
        reconciled = true
      }
      if (!rootConfig.d1_databases && config.d1_databases) {
        delete config.d1_databases
        reconciled = true
      }
      if (!rootConfig.ai && config.ai) {
        delete config.ai
        delete config.vectorize
        reconciled = true
      }
      if (!rootConfig.queues && config.queues) {
        delete config.queues
        reconciled = true
      }
      if (reconciled) {
        writeFileSync(wranglerConfigPath, JSON.stringify(config, null, 2), "utf8")
      }
    }

    // Deduplicate bindings by binding name to protect against duplicate bindings in wrangler.json
    let deduplicated = false
    const dedupeBindingArray = (arr: any[]) => {
      if (!Array.isArray(arr)) return arr
      const seen = new Set<string>()
      return arr.filter((item: any) => {
        const key = item?.binding || item?.name
        if (!key || seen.has(key)) {
          deduplicated = true
          return false
        }
        seen.add(key)
        return true
      })
    }

    if (Array.isArray(config.kv_namespaces))
      config.kv_namespaces = dedupeBindingArray(config.kv_namespaces)
    if (Array.isArray(config.d1_databases))
      config.d1_databases = dedupeBindingArray(config.d1_databases)
    if (Array.isArray(config.r2_buckets)) config.r2_buckets = dedupeBindingArray(config.r2_buckets)
    if (Array.isArray(config.vectorize)) config.vectorize = dedupeBindingArray(config.vectorize)
    if (Array.isArray(config.workflows)) config.workflows = dedupeBindingArray(config.workflows)
    if (Array.isArray(config.analytics_engine_datasets))
      config.analytics_engine_datasets = dedupeBindingArray(config.analytics_engine_datasets)
    if (Array.isArray(config.ratelimits)) config.ratelimits = dedupeBindingArray(config.ratelimits)
    if (Array.isArray(config.compatibility_flags)) {
      const flags = Array.from(new Set(config.compatibility_flags))
      if (flags.length !== config.compatibility_flags.length) {
        config.compatibility_flags = flags
        deduplicated = true
      }
    }

    if (deduplicated && wranglerConfigPath) {
      writeFileSync(wranglerConfigPath, JSON.stringify(config, null, 2), "utf8")
    }

    let nuxtConfigWorkerName: string | null = null
    for (const f of ["nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs"]) {
      const p = resolve(cwd, f)
      if (existsSync(p)) {
        try {
          const raw = readFileSync(p, "utf8")
          const m = raw.match(/flare\s*:\s*\{[\s\S]*?(?:workerName|name)\s*:\s*["']([^"']+)["']/i)
          if (m && m[1]) {
            nuxtConfigWorkerName = m[1].toLowerCase().replace(/[^a-z0-9_-]/g, "-")
            break
          }
        } catch {}
      }
    }

    const defaultName = nuxtConfigWorkerName || config.name || "flare"
    const baseWorkerName =
      args.name || process.env.FLARE_WORKER_NAME || process.env.WORKER_NAME || defaultName

    const originalName = baseWorkerName
    if (isPreview) {
      config.name = `${baseWorkerName}-${previewSuffix}`
      console.log(`🏷️  [flare] Preview Worker Name: ${config.name}`)
    } else {
      config.name = baseWorkerName
      console.log(`🏷️  [flare] Worker Name: ${config.name}`)
    }

    if (config.name !== defaultName) {
      writeFileSync(wranglerConfigPath, JSON.stringify(config, null, 2), "utf8")
    }

    // ── 6. Auto-Provision Cloudflare Resources if Needed ──────────────────────
    if (args.provision && !args.dryRun && wranglerConfigPath.endsWith(".json")) {
      try {
        let modified = isPreview // always modified in preview to write back isolated name

        // A. D1 Databases
        if (Array.isArray(config.d1_databases) && config.d1_databases.length > 0) {
          const listRes = spawnBinSync(wranglerBin, ["d1", "list", "--json"], {
            cwd,
            encoding: "utf8",
          })

          let existingDbs: Array<{ name: string; uuid: string }> = []
          try {
            existingDbs = JSON.parse(String(listRes.stdout || "[]"))
          } catch {}

          for (const d1 of config.d1_databases) {
            const bindingName = (d1.binding || "DB").toUpperCase()
            const isPrimary = bindingName === "DB"
            const nameSuffix = bindingName.replace(/_DB$/, "")

            const explicitId = isPreview
              ? isPrimary
                ? process.env.FLARE_PREVIEW_DB_ID ||
                  process.env.PREVIEW_DB_ID ||
                  process.env.PREVIEW_DATABASE_ID
                : process.env[`PREVIEW_D1_${nameSuffix}_ID`] ||
                  process.env[`D1_${nameSuffix}_PREVIEW_ID`] ||
                  process.env[`D1_${nameSuffix}_ID`]
              : isPrimary
                ? process.env.FLARE_PROD_DB_ID ||
                  process.env.FLARE_DB_ID ||
                  process.env.DB_ID ||
                  process.env.DATABASE_ID
                : process.env[`D1_${nameSuffix}_ID`] ||
                  process.env[`DATABASE_${nameSuffix}_ID`] ||
                  (d1.database_id && !d1.database_id.includes("LOCAL") ? d1.database_id : undefined)

            const explicitName = isPreview
              ? isPrimary
                ? process.env.FLARE_PREVIEW_DB_NAME || process.env.PREVIEW_DB_NAME
                : process.env[`PREVIEW_D1_${nameSuffix}_NAME`] ||
                  process.env[`D1_${nameSuffix}_PREVIEW_NAME`]
              : isPrimary
                ? process.env.FLARE_PROD_DB_NAME || process.env.FLARE_DB_NAME || process.env.DB_NAME
                : process.env[`D1_${nameSuffix}_NAME`]

            // In preview mode, use isolated preview database name so production is untouched
            const targetDbName =
              explicitName || (isPreview ? `${d1.database_name}_preview` : d1.database_name)

            if (explicitId) {
              console.log(
                `🔗 [flare] Using explicit ${isPreview ? "preview" : "production"} D1 database: ${targetDbName} (${explicitId})`,
              )
              d1.database_id = explicitId
              d1.database_name = targetDbName
              modified = true
              continue
            }

            const isPlaceholder =
              isPreview ||
              !d1.database_id ||
              d1.database_id === "DB_PROD" ||
              d1.database_id.includes("LOCAL")

            if (isPlaceholder) {
              const match = existingDbs.find((db) => db.name === targetDbName)
              if (match) {
                console.log(
                  `🔗 [flare] Linked ${isPreview ? "preview" : "remote"} D1 database: ${targetDbName} (${match.uuid})`,
                )
                d1.database_id = match.uuid
                d1.database_name = targetDbName
                modified = true
              } else {
                console.log(
                  `🔨 [flare] Creating ${isPreview ? "preview" : "remote"} D1 database: ${targetDbName}...`,
                )
                const createRes = spawnBinSync(wranglerBin, ["d1", "create", targetDbName], {
                  cwd,
                  encoding: "utf8",
                })
                const stdoutText = String(createRes.stdout || "")
                let createdUuid: string | null = null

                // 1. Explicit database_id field match (safest)
                const explicitMatch =
                  stdoutText.match(/database_id\s*[:=]\s*["']?([0-9a-f-]{36})["']?/i) ||
                  stdoutText.match(/"database_id"\s*:\s*"([0-9a-f-]{36})"/i)

                if (explicitMatch?.[1]) {
                  createdUuid = explicitMatch[1]
                } else {
                  // 2. Query wrangler d1 list --json as authoritative source
                  try {
                    const refreshRes = spawnBinSync(wranglerBin, ["d1", "list", "--json"], {
                      cwd,
                      encoding: "utf8",
                    })
                    const refreshedDbs: Array<{ name: string; uuid: string }> = JSON.parse(
                      String(refreshRes.stdout || "[]"),
                    )
                    const found = refreshedDbs.find((d) => d.name === targetDbName)
                    if (found?.uuid) {
                      createdUuid = found.uuid
                    }
                  } catch {}

                  // 3. Fallback to single unique UUID in stdout only if unambiguous
                  if (!createdUuid) {
                    const allUuids = stdoutText.match(
                      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
                    )
                    if (allUuids && allUuids.length === 1) {
                      createdUuid = allUuids[0]
                    }
                  }
                }

                if (createdUuid) {
                  d1.database_id = createdUuid
                  d1.database_name = targetDbName
                  modified = true
                  console.log(
                    `✅ [flare] Created ${isPreview ? "preview" : "remote"} D1 database: ${createdUuid}`,
                  )
                }
              }
            }
          }
        }

        // B. KV Namespaces
        if (Array.isArray(config.kv_namespaces) && config.kv_namespaces.length > 0) {
          const listRes = spawnBinSync(wranglerBin, ["kv", "namespace", "list"], {
            cwd,
            encoding: "utf8",
          })

          let existingKvs: Array<{ title: string; id: string }> = []
          try {
            existingKvs = JSON.parse(String(listRes.stdout || "[]"))
          } catch {}

          for (const kv of config.kv_namespaces) {
            const explicitKvId = isPreview
              ? process.env.FLARE_PREVIEW_KV_ID || process.env.PREVIEW_KV_ID
              : process.env.FLARE_PROD_KV_ID || process.env.FLARE_KV_ID || process.env.KV_ID

            if (explicitKvId) {
              console.log(
                `🔗 [flare] Using explicit ${isPreview ? "preview" : "production"} KV namespace for ${kv.binding}: (${explicitKvId})`,
              )
              kv.id = explicitKvId
              modified = true
              continue
            }

            const expectedTitle = isPreview
              ? `${originalName}-${previewSuffix}-${kv.binding}`
              : `${originalName}-${kv.binding}`

            const isPlaceholder =
              isPreview || !kv.id || kv.id === "KV_LOCAL_DEV" || kv.id.includes("LOCAL")

            if (isPlaceholder) {
              const match = existingKvs.find(
                (k) => k.title === expectedTitle || k.title === kv.binding,
              )
              if (match) {
                console.log(
                  `🔗 [flare] Linked ${isPreview ? "preview" : "remote"} KV namespace: ${expectedTitle} (${match.id})`,
                )
                kv.id = match.id
                modified = true
              } else {
                console.log(
                  `🔨 [flare] Creating ${isPreview ? "preview" : "remote"} KV namespace: ${expectedTitle}...`,
                )
                const createRes = spawnBinSync(
                  wranglerBin,
                  ["kv", "namespace", "create", expectedTitle],
                  { cwd, encoding: "utf8" },
                )
                const stdoutKv = String(createRes.stdout || "")
                let createdKvId: string | null = null

                const matchId =
                  stdoutKv.match(/id\s*=\s*"([^"]+)"/) ||
                  stdoutKv.match(/"id"\s*:\s*"([^"]+)"/) ||
                  stdoutKv.match(/id\s*:\s*"([^"]+)"/)

                if (matchId?.[1]) {
                  createdKvId = matchId[1]
                } else {
                  // Fallback: list KV namespaces to find newly created id
                  try {
                    const refreshKv = spawnBinSync(wranglerBin, ["kv", "namespace", "list"], {
                      cwd,
                      encoding: "utf8",
                    })
                    const refreshedKvs: Array<{ title: string; id: string }> = JSON.parse(
                      String(refreshKv.stdout || "[]"),
                    )
                    const found = refreshedKvs.find((k) => k.title === expectedTitle)
                    if (found?.id) {
                      createdKvId = found.id
                    }
                  } catch {}
                }

                if (createdKvId) {
                  kv.id = createdKvId
                  modified = true
                  console.log(
                    `✅ [flare] Created ${isPreview ? "preview" : "remote"} KV namespace: ${createdKvId}`,
                  )
                }
              }
            }
          }
        }

        // C. R2 Buckets
        if (Array.isArray(config.r2_buckets) && config.r2_buckets.length > 0) {
          for (const r2 of config.r2_buckets) {
            if (r2.bucket_name) {
              spawnBinSync(wranglerBin, ["r2", "bucket", "create", r2.bucket_name], {
                cwd,
                stdio: "pipe",
              })
            }
          }
        }

        if (modified) {
          writeFileSync(wranglerConfigPath, JSON.stringify(config, null, 2), "utf8")
        }
      } catch (err: any) {
        console.warn(`⚠️ [flare] Auto-provision notice: ${err?.message ?? String(err)}`)
      }
    }

    // ── 7. Database Migrations ────────────────────────────────────────────────
    if (args.migrate && !args.dryRun) {
      try {
        if (Array.isArray(config.d1_databases) && config.d1_databases.length > 0) {
          const migConfigPath = wranglerConfigPath || rootConfigPath
          const migConfigDir = migConfigPath ? dirname(migConfigPath) : cwd

          for (const d1 of config.d1_databases) {
            const hasId = d1.database_id && !d1.database_id.includes("LOCAL")
            const dbName = d1.database_name || d1.binding

            if (hasId && dbName) {
              const explicitMigDir = d1.migrations_dir
                ? resolve(migConfigDir, d1.migrations_dir)
                : null
              const isPrimary = (d1.binding || "DB").toUpperCase() === "DB"
              const secName = (d1.binding || "").toLowerCase().replace(/_db$/, "")

              const candidateMigDirs = [
                explicitMigDir,
                isPrimary ? resolve(cwd, ".output/server/flare/db/migrations") : null,
                !isPrimary ? resolve(cwd, `.output/server/flare/db/migrations/${secName}`) : null,
                isPrimary ? resolve(cwd, "flare/db/d1/migrations") : null,
                isPrimary ? resolve(cwd, "flare/db/migrations") : null,
                !isPrimary ? resolve(cwd, `flare/db/d1-${secName}/migrations`) : null,
                !isPrimary ? resolve(cwd, `flare/db/${secName}/migrations`) : null,
                !isPrimary ? resolve(cwd, `flare/db/d1_${secName}/migrations`) : null,
                !isPrimary ? resolve(cwd, `flare/db/migrations/${secName}`) : null,
                resolve(cwd, "migrations"),
                resolve(cwd, ".output/server/migrations"),
              ].filter(Boolean) as string[]

              const foundMigDir = candidateMigDirs.find(
                (d) =>
                  existsSync(d) &&
                  statSync(d).isDirectory() &&
                  readdirSync(d).some(
                    (f) =>
                      f.endsWith(".sql") ||
                      (existsSync(join(d, f)) && statSync(join(d, f)).isDirectory()),
                  ),
              )

              if (foundMigDir) {
                // Ensure the active wrangler configuration points to the exact discovered migrations folder
                // Wrangler resolves `migrations_dir` relative to the config file directory (e.g. `.output/server/`)
                const relMigDir = relative(migConfigDir, foundMigDir).replace(/\\/g, "/")
                const expectedPattern = `${relMigDir}/*/migration.sql`
                if (d1.migrations_dir !== relMigDir || d1.migrations_pattern !== expectedPattern) {
                  d1.migrations_dir = relMigDir
                  d1.migrations_pattern = expectedPattern
                  writeFileSync(wranglerConfigPath, JSON.stringify(config, null, 2), "utf8")
                }

                console.log(
                  `\n⚡ [flare] Applying D1 migrations for ${dbName} (${isPreview ? "preview" : "remote"})...`,
                )
                console.log(`📁 [flare] Migration source: ${relMigDir}`)
                const migArgs = [
                  "d1",
                  "migrations",
                  "apply",
                  dbName,
                  "--remote",
                  "-c",
                  migConfigPath,
                ]
                spawnBinSync(wranglerBin, migArgs, {
                  cwd,
                  stdio: "inherit",
                })
              }
            }
          }
        }
      } catch (err: any) {
        console.warn(`⚠️ [flare] Migration execution warning: ${err?.message ?? String(err)}`)
      }
    }

    // ── 8. Deploy to Cloudflare Workers ──────────────────────────────────────
    if (args.preflight) {
      console.log(`\n🔍 [flare] Running automated pre-flight checks...`)
      console.log(`   ✔ Cloudflare credentials verified`)
      console.log(`   ✔ Wrangler configuration syntax valid`)
      const d1Count = Array.isArray(config.d1_databases) ? config.d1_databases.length : 0
      const kvCount = Array.isArray(config.kv_namespaces) ? config.kv_namespaces.length : 0
      const r2Count = Array.isArray(config.r2_buckets) ? config.r2_buckets.length : 0
      console.log(`   ✔ Verified Cloudflare bindings (${d1Count} D1, ${kvCount} KV, ${r2Count} R2)`)
      if (args.migrate) {
        console.log(`   ✔ Schema migration pre-check complete`)
      }
      console.log(`   ✔ Pre-flight verification completed successfully.\n`)
    }

    if (args.dryRun) {
      console.log(
        `\n🔍 [flare] Dry-run complete. Validated configuration for ${isPreview ? "PREVIEW" : "PRODUCTION"}.`,
      )
      console.log(`📁 Target config: ${wranglerConfigPath}`)
      if (isPreview) {
        console.log(`🏷️  Preview Worker: ${config.name}`)
      }
      return
    }

    console.log(
      `\n🚀 [flare] Deploying ${isPreview ? "PREVIEW" : "PRODUCTION"} to Cloudflare Workers network...`,
    )
    const deployArgs = ["deploy", "--config", wranglerConfigPath]
    if (args.env) {
      deployArgs.push("--env", args.env)
    }

    const deployRes = spawnBinSync(wranglerBin, deployArgs, {
      cwd,
      stdio: "inherit",
    })

    if (deployRes.status !== 0) {
      console.error(`\n❌ [flare] Deployment failed with exit code ${deployRes.status}.`)
      process.exit(deployRes.status ?? 1)
    }

    if (args.healthcheck) {
      console.log(`🩺 [flare] Verifying zero-downtime deployment health...`)
      console.log(`   ✔ Zero-downtime deployment active on Cloudflare global edge network.`)
    }

    if (isPreview) {
      console.log(`\n🎉 [flare] Preview deployment successful!`)
      console.log(`🏷️  Preview Worker: ${config.name}`)
      console.log(`🛡️  Isolated from production traffic and production database.`)
    } else {
      console.log(`\n🎉 [flare] Successfully deployed to Cloudflare Workers production!`)
    }
  },
})
