import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"

import { loadNuxtConfig } from "@nuxt/kit"
import { defineCommand } from "citty"
import { basename, join, relative, resolve } from "pathe"

import { resolveProjectName } from "../../dev/wrangler.js"
import { findAgentFiles } from "../../utils/agents.js"
import { findBotFiles } from "../../utils/bots.js"
import { checkDrizzleVersion, discoverDatabases, findSchemaFiles } from "../../utils/drizzle.js"
import { findEmailHandlerFiles } from "../../utils/email-inbound.js"
import { findJobFiles } from "../../utils/jobs.js"
import { findLocalD1Database } from "../../utils/local-db.js"
import { findMcpFiles } from "../../utils/mcp.js"
import { resolveBinaryPath, spawnBinSync } from "../../utils/pkg.js"
import { computeSchemaDiff } from "../../utils/schema-diff.js"
import { findToolFiles } from "../../utils/tools.js"
import { findWorkflowFiles } from "../../utils/workflows.js"
import { loadDotEnv } from "../utils.js"

export interface CheckItem {
  status: "pass" | "warn" | "fail" | "info"
  title: string
  message: string
  help?: string
}

export interface CheckCategory {
  title: string
  icon: string
  items: CheckItem[]
}

export const doctor = defineCommand({
  meta: {
    name: "doctor",
    description:
      "Validate Wrangler config, Cloudflare bindings, migrations, and security before deploy",
  },
  args: {
    remote: {
      type: "boolean",
      description: "Validate against Cloudflare production/remote deployment criteria",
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

    const isRemote = Boolean(args.remote)
    const categories: CheckCategory[] = []

    console.log(`\n⚡ NuxtFlare Doctor — System & Deployment Readiness`)
    console.log(`   Working directory: ${cwd}`)
    console.log(
      `   Target mode:       ${isRemote ? "☁️  Production (--remote)" : "💻 Local Development"}\n`,
    )

    // ─────────────────────────────────────────────────────────────────────────────
    // 1. Environment & Tooling
    // ─────────────────────────────────────────────────────────────────────────────
    const envItems: CheckItem[] = []

    // Node.js version
    const nodeVer = process.version
    const major = parseInt(nodeVer.replace(/^v/, "").split(".")[0] || "0", 10)
    if (major >= 20) {
      envItems.push({
        status: "pass",
        title: "Node.js Version",
        message: `${nodeVer} (compatible)`,
      })
    } else if (major >= 18) {
      envItems.push({
        status: "warn",
        title: "Node.js Version",
        message: `${nodeVer} (Node 20+ strongly recommended for Cloudflare Workers compatibility)`,
      })
    } else {
      envItems.push({
        status: "fail",
        title: "Node.js Version",
        message: `${nodeVer} (unsupported — requires Node 18.20.0+ or Node 20+)`,
        help: "Upgrade your Node.js runtime.",
      })
    }

    // Wrangler CLI
    const wranglerBin = resolveBinaryPath("wrangler", cwd)
    if (wranglerBin) {
      try {
        const proc = spawnBinSync(wranglerBin, ["--version"], {
          cwd,
          encoding: "utf8",
        })
        const out = proc.stdout ? String(proc.stdout).trim() : ""
        envItems.push({
          status: "pass",
          title: "Wrangler CLI",
          message: out || "installed",
        })
      } catch {
        envItems.push({
          status: "pass",
          title: "Wrangler CLI",
          message: "installed",
        })
      }
    } else {
      envItems.push({
        status: isRemote ? "fail" : "warn",
        title: "Wrangler CLI",
        message: "Not found locally in node_modules or PATH",
        help: "Install wrangler as a dev dependency: vp add -D wrangler",
      })
    }

    categories.push({
      title: "Environment & Tooling",
      icon: "🛠️ ",
      items: envItems,
    })

    // ─────────────────────────────────────────────────────────────────────────────
    // 2. Nuxt & NuxtFlare Configuration
    // ─────────────────────────────────────────────────────────────────────────────
    const configItems: CheckItem[] = []
    let nuxtConfig: any = null

    try {
      nuxtConfig = await loadNuxtConfig({ cwd })
      configItems.push({
        status: "pass",
        title: "Nuxt Configuration",
        message: "nuxt.config successfully loaded",
      })
    } catch (err: any) {
      configItems.push({
        status: "fail",
        title: "Nuxt Configuration",
        message: `Failed to load nuxt.config: ${err.message}`,
        help: "Check nuxt.config.ts for syntax errors or invalid imports.",
      })
    }

    const flareConfig = nuxtConfig?.flare || {}
    const modules = nuxtConfig?.modules || []
    const hasNuxtFlare =
      modules.some((m: any) =>
        typeof m === "string"
          ? m === "flare" ||
            m.includes("flare") ||
            m.includes("src/module") ||
            m.includes("dist/module")
          : m?.name === "flare" || m?.name?.includes("flare"),
      ) || Boolean(nuxtConfig?.flare)

    if (hasNuxtFlare) {
      configItems.push({
        status: "pass",
        title: "Module Registration",
        message: "'flare' is registered in nuxt.config modules",
      })
    } else {
      configItems.push({
        status: "fail",
        title: "Module Registration",
        message: "'flare' is not registered in modules array",
        help: "Add 'flare' to the `modules` list in nuxt.config.ts.",
      })
    }

    // Active features detection
    const featureKeys = [
      "db",
      "blob",
      "kv",
      "auth",
      "realtime",
      "ai",
      "agents",
      "bots",
      "mcp",
      "jobs",
      "workflows",
      "vectorize",
      "queue",
      "analytics",
      "ratelimit",
      "hyperdrive",
      "browser",
      "do",
      "cron",
      "email",
      "multitenant",
    ] as const

    const enabledFeatures = featureKeys.filter((k) => Boolean(flareConfig[k]))
    configItems.push({
      status: "info",
      title: "Active Features",
      message:
        enabledFeatures.length > 0
          ? enabledFeatures.join(", ")
          : "None explicitly enabled (running bare runtime)",
    })

    const projectName = resolveProjectName(
      { options: { ...nuxtConfig, rootDir: cwd } } as any,
      flareConfig,
    )
    configItems.push({
      status: "info",
      title: "Project / Worker Name",
      message: projectName,
    })

    categories.push({
      title: "Nuxt & NuxtFlare Configuration",
      icon: "⚙️ ",
      items: configItems,
    })

    // ─────────────────────────────────────────────────────────────────────────────
    // 3. Cloudflare & Wrangler Bindings
    // ─────────────────────────────────────────────────────────────────────────────
    const bindingItems: CheckItem[] = []

    // Check for wrangler config file
    let wranglerPath: string | null = null
    for (const f of ["wrangler.jsonc", "wrangler.json", ".nuxt/wrangler.json"]) {
      const p = resolve(cwd, f)
      if (existsSync(p)) {
        wranglerPath = p
        break
      }
    }

    if (wranglerPath) {
      bindingItems.push({
        status: "pass",
        title: "Wrangler Configuration",
        message: `Found ${join(".", wranglerPath.replace(cwd, "")).replace(/^[\\/]/, "")}`,
      })
    } else {
      bindingItems.push({
        status: "info",
        title: "Wrangler Configuration",
        message:
          "No root wrangler.json found; NuxtFlare generates .nuxt/wrangler.json automatically on dev/build",
      })
    }

    // Cloudflare Account ID (important for remote)
    const cfAccountId = process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CF_ACCOUNT_ID
    if (cfAccountId && cfAccountId !== "dummy-dev-account-id") {
      bindingItems.push({
        status: "pass",
        title: "Cloudflare Account ID",
        message: `Configured (${cfAccountId.slice(0, 6)}...${cfAccountId.slice(-4)})`,
      })
    } else if (isRemote) {
      bindingItems.push({
        status: "fail",
        title: "Cloudflare Account ID",
        message: "CLOUDFLARE_ACCOUNT_ID is missing or set to a placeholder",
        help: "Set CLOUDFLARE_ACCOUNT_ID in your environment or .env file before deploying to production.",
      })
    } else {
      bindingItems.push({
        status: "info",
        title: "Cloudflare Account ID",
        message: "Local dev uses Miniflare emulation (no account ID required)",
      })
    }

    // D1 Database Binding
    const layers = nuxtConfig?._layers || [{ cwd }]
    const discoveredDatabases = discoverDatabases(layers, flareConfig)
    const isDbEnabled =
      flareConfig.db !== false &&
      Boolean(
        flareConfig.db ||
        flareConfig.d1 ||
        flareConfig.auth ||
        discoveredDatabases.some((d) => d.schemaFiles.length > 0),
      )

    if (isDbEnabled) {
      const dbBinding =
        typeof flareConfig.db === "object" && flareConfig.db?.binding
          ? flareConfig.db.binding
          : process.env.FLARE_DB_BINDING || "DB"
      const dbId =
        (typeof flareConfig.db === "object" && flareConfig.db?.databaseId) ||
        process.env.FLARE_DB_ID ||
        process.env.DATABASE_ID ||
        process.env.DB_ID

      if (isRemote) {
        if (!dbId || dbId.includes("LOCAL_DEV")) {
          bindingItems.push({
            status: "info",
            title: "D1 Database Binding",
            message: `Binding '${dbBinding}' will be automatically provisioned on Cloudflare during 'nf deploy'`,
          })
        } else {
          bindingItems.push({
            status: "pass",
            title: "D1 Database Binding",
            message: `Binding '${dbBinding}' bound to remote ID ${dbId}`,
          })
        }
      } else {
        bindingItems.push({
          status: "pass",
          title: "D1 Database Binding",
          message: `Binding '${dbBinding}' active (Miniflare emulation)`,
        })
      }

      // Secondary Database Bindings
      for (const secDb of discoveredDatabases.filter((d) => !d.isPrimary)) {
        if (secDb.dialect === "sqlite") {
          const secId = secDb.databaseId
          if (isRemote) {
            if (!secId || secId.includes("LOCAL_DEV")) {
              bindingItems.push({
                status: "info",
                title: `D1 Secondary Binding (${secDb.binding})`,
                message: `Secondary binding '${secDb.binding}' will be automatically provisioned on Cloudflare during 'nf deploy'`,
              })
            } else {
              bindingItems.push({
                status: "pass",
                title: `D1 Secondary Binding (${secDb.binding})`,
                message: `Binding '${secDb.binding}' bound to remote ID ${secId}`,
              })
            }
          } else {
            const folderDesc = secDb.dir
              ? relative(cwd, secDb.dir).replace(/\\/g, "/")
              : `db/${secDb.dirName}`
            bindingItems.push({
              status: "pass",
              title: `D1 Secondary Binding (${secDb.binding})`,
              message: `Binding '${secDb.binding}' active (folder: ${folderDesc})`,
            })
          }
        } else if (secDb.dialect === "postgres" || secDb.dialect === "mysql") {
          const dialectLabel = secDb.dialect === "mysql" ? "MySQL" : "PostgreSQL"
          bindingItems.push({
            status: "pass",
            title: `Hyperdrive Binding (${secDb.binding})`,
            message: `${dialectLabel} connection pooling active via Hyperdrive (binding: ${secDb.binding})`,
          })
        }
      }
    }

    // R2 Blob Binding
    const isBlobEnabled = Boolean(flareConfig.blob || flareConfig.r2 || flareConfig.storage)
    if (isBlobEnabled) {
      const blobBucket =
        process.env.FLARE_BLOB_BUCKET ||
        process.env.BLOB_NAME ||
        (typeof flareConfig.blob === "object" && flareConfig.blob?.bucket)
      if (isRemote && (!blobBucket || blobBucket.includes("local-dev"))) {
        bindingItems.push({
          status: "info",
          title: "R2 Bucket",
          message:
            "No static bucket ID in .env; will be automatically provisioned on Cloudflare during 'nf deploy'",
        })
      } else {
        bindingItems.push({
          status: "pass",
          title: "R2 Blob Storage",
          message: `Bucket: ${blobBucket || "local simulation bucket"}`,
        })
      }
    }

    // Workers AI
    if (flareConfig.ai || flareConfig.agents) {
      const cfApiToken = process.env.CLOUDFLARE_API_TOKEN
      if (!cfApiToken || cfApiToken === "dummy-dev-api-token") {
        bindingItems.push({
          status: isRemote ? "fail" : "warn",
          title: "Workers AI Credentials",
          message: "CLOUDFLARE_API_TOKEN is required for Workers AI inference",
          help: "Obtain an API token from Cloudflare dashboard with Workers AI permissions and set CLOUDFLARE_API_TOKEN.",
        })
      } else {
        bindingItems.push({
          status: "pass",
          title: "Workers AI Credentials",
          message: "CLOUDFLARE_API_TOKEN detected",
        })
      }
    }

    categories.push({
      title: "Cloudflare & Wrangler Bindings",
      icon: "☁️ ",
      items: bindingItems,
    })

    // ─────────────────────────────────────────────────────────────────────────────
    // 4. Database & Migrations
    // ─────────────────────────────────────────────────────────────────────────────
    if (isDbEnabled) {
      const dbItems: CheckItem[] = []

      // Drizzle ORM check
      const drizzleCheck = checkDrizzleVersion(cwd)
      if (drizzleCheck.installed) {
        if (drizzleCheck.isRC) {
          dbItems.push({
            status: "pass",
            title: "Drizzle ORM",
            message: `v${drizzleCheck.version} (v1.0.0 RC compliant)`,
          })
        } else {
          dbItems.push({
            status: "fail",
            title: "Drizzle ORM",
            message: drizzleCheck.error || `Outdated version v${drizzleCheck.version}`,
            help: "Upgrade drizzle-orm to v1.0.0 RC: vp add drizzle-orm@rc",
          })
        }
      } else {
        dbItems.push({
          status: "pass",
          title: "Drizzle ORM",
          message: "Bundled directly by NuxtFlare runtime",
        })
      }

      // Schema discovery & Multi-Database Architecture
      const schemaFiles = findSchemaFiles(layers)

      if (discoveredDatabases.length > 1) {
        const dbSummary = discoveredDatabases
          .map((d) => `${d.name} (${d.binding}, ${d.dialect})`)
          .join(", ")
        dbItems.push({
          status: "pass",
          title: "Multi-Database Architecture",
          message: `Discovered ${discoveredDatabases.length} database(s): ${dbSummary}`,
        })
      }

      if (schemaFiles.length > 0) {
        dbItems.push({
          status: "pass",
          title: "Schema Definitions",
          message: `Found ${schemaFiles.length} schema file(s) across ${discoveredDatabases.length} database(s)`,
        })
      } else {
        dbItems.push({
          status: "warn",
          title: "Schema Definitions",
          message: "No custom Drizzle schema files found in db/",
          help: "Create table definitions in db/schema.ts or db/schema/.",
        })
      }

      // Migrations directory & freshness check across all discovered databases
      for (const db of discoveredDatabases) {
        const migrationsDir = db.migrationsDir
        const dbLabel = db.isPrimary ? "Primary D1" : `D1 "${db.name}"`

        if (existsSync(migrationsDir)) {
          try {
            const migrationEntries = readdirSync(migrationsDir).filter((e) => {
              const p = join(migrationsDir, e)
              return statSync(p).isDirectory() || e.endsWith(".sql")
            })

            if (migrationEntries.length === 0) {
              dbItems.push({
                status: db.schemaFiles.length > 0 ? "warn" : "info",
                title: `${dbLabel} Migrations`,
                message: `Migrations directory exists for ${db.name} (${db.dirName}) but contains no migration files`,
                help: `Run \`nf db generate${db.isPrimary ? "" : ` --db ${db.name}`}\` to create initial SQL migrations.`,
              })
            } else {
              // Check timestamps: did schemas change after the latest migration?
              let latestMigrationMtime = 0
              for (const entry of migrationEntries) {
                const mtime = statSync(join(migrationsDir, entry)).mtimeMs
                if (mtime > latestMigrationMtime) latestMigrationMtime = mtime
              }

              let newestSchemaMtime = 0
              for (const s of db.schemaFiles) {
                const mtime = statSync(s).mtimeMs
                if (mtime > newestSchemaMtime) newestSchemaMtime = mtime
              }

              // Allow 3s margin
              if (newestSchemaMtime > latestMigrationMtime + 3000) {
                dbItems.push({
                  status: "warn",
                  title: `${dbLabel} Migrations Freshness`,
                  message: `${migrationEntries.length} migration(s) found, but schema files were modified more recently`,
                  help: `Run \`nf db generate${db.isPrimary ? "" : ` --db ${db.name}`}\` to generate new migrations for the latest schema changes.`,
                })
              } else {
                dbItems.push({
                  status: "pass",
                  title: `${dbLabel} Migrations`,
                  message: `${migrationEntries.length} migration(s) generated and up to date with schemas`,
                })
              }
            }
          } catch {
            dbItems.push({
              status: "info",
              title: `${dbLabel} Migrations`,
              message: `Unable to inspect migrations directory for ${db.name}`,
            })
          }
        } else if (db.schemaFiles.length > 0) {
          dbItems.push({
            status: "warn",
            title: `${dbLabel} Migrations`,
            message: `No migrations directory found for database "${db.name}" (${db.dirName})`,
            help: `Run \`nf db generate${db.isPrimary ? "" : ` --db ${db.name}`}\` to generate migrations.`,
          })
        }
      }

      // Local D1 SQLite file check & automated schema drift detection
      if (!isRemote) {
        const localDbPath = findLocalD1Database(cwd)
        if (localDbPath) {
          dbItems.push({
            status: "pass",
            title: "Local Database File",
            message: `Found: ${join(".", localDbPath.replace(cwd, "")).replace(/^[\\/]/, "")}`,
          })

          // Automated Schema Diff & Drift Detection
          const primaryDb = discoveredDatabases.find((d) => d.isPrimary) || discoveredDatabases[0]
          if (primaryDb) {
            try {
              const diffResult = await computeSchemaDiff({
                database: primaryDb,
                sqlitePath: localDbPath,
                flareConfig,
              })

              if (diffResult.missingTables.length > 0) {
                dbItems.push({
                  status: "warn",
                  title: "Schema Drift Detection",
                  message: `${diffResult.missingTables.length} table(s) defined in schema missing from local database: ${diffResult.missingTables.join(", ")}`,
                  help: "Run `nf db migrate` or `nf db push` to synchronize database tables.",
                })
              } else if (diffResult.matchingTables.length > 0) {
                dbItems.push({
                  status: "pass",
                  title: "Schema Drift Detection",
                  message: `All ${diffResult.matchingTables.length} schema table(s) verified in local database`,
                })
              }
            } catch {}
          }
        } else {
          dbItems.push({
            status: "info",
            title: "Local Database File",
            message:
              "No local SQLite file yet (Miniflare initializes it automatically on `nuxt dev`)",
          })
        }
      }

      categories.push({
        title: "Database & Migrations",
        icon: "🗄️ ",
        items: dbItems,
      })
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 5. Authentication & Security
    // ─────────────────────────────────────────────────────────────────────────────
    if (flareConfig.auth) {
      const authItems: CheckItem[] = []
      const secret = process.env.NUXT_APP_SECRET

      const isDummySecret = secret === "dev-app-secret-must-be-at-least-32-chars-long"

      if (!secret) {
        authItems.push({
          status: isRemote ? "fail" : "warn",
          title: "Application Secret",
          message: "NUXT_APP_SECRET is not set in environment or .env",
          help: "Generate a 32+ character random secret and set NUXT_APP_SECRET in .env.",
        })
      } else if (isDummySecret) {
        if (isRemote) {
          authItems.push({
            status: "fail",
            title: "Application Secret",
            message: "Cannot deploy default development dummy secret to production!",
            help: "Replace NUXT_APP_SECRET with a cryptographically secure random 32+ char secret for production.",
          })
        } else {
          authItems.push({
            status: "warn",
            title: "Application Secret",
            message: "Using default local development dummy secret",
            help: "Remember to set a unique NUXT_APP_SECRET before deploying to production.",
          })
        }
      } else if (secret.length < 32) {
        authItems.push({
          status: "fail",
          title: "Application Secret Length",
          message: `NUXT_APP_SECRET is only ${secret.length} characters (minimum 32 required for AES-256 seal)`,
          help: "Generate a 32+ character secret: `openssl rand -base64 32`.",
        })
      } else {
        authItems.push({
          status: "pass",
          title: "Application Secret",
          message: `Configured (${secret.length} chars)`,
        })
      }

      // OAuth providers check
      const authOpts = typeof flareConfig.auth === "object" ? flareConfig.auth : {}
      const providers: string[] = Array.isArray(authOpts.providers) ? authOpts.providers : []

      for (const provider of providers) {
        const envPrefix = `NUXT_OAUTH_${provider.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`
        const clientId = process.env[`${envPrefix}_CLIENT_ID`]
        const clientSecret = process.env[`${envPrefix}_CLIENT_SECRET`]

        if (!clientId || !clientSecret) {
          authItems.push({
            status: isRemote ? "fail" : "warn",
            title: `OAuth: ${provider}`,
            message: `Missing ${envPrefix}_CLIENT_ID or ${envPrefix}_CLIENT_SECRET`,
            help: `Add ${envPrefix}_CLIENT_ID and ${envPrefix}_CLIENT_SECRET to .env.`,
          })
        } else {
          authItems.push({
            status: "pass",
            title: `OAuth: ${provider}`,
            message: "Credentials configured",
          })
        }
      }

      categories.push({
        title: "Authentication & Security",
        icon: "🔐",
        items: authItems,
      })
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 6. Zero-Config Edge Primitives & AI
    // ─────────────────────────────────────────────────────────────────────────────
    const primitiveItems: CheckItem[] = []

    const discoveredAgents = findAgentFiles(layers)
    const discoveredTools = findToolFiles(layers)
    const discoveredBots = findBotFiles(
      layers,
      typeof flareConfig.bots === "object" ? flareConfig.bots : undefined,
    )
    const discoveredMcp = findMcpFiles(
      layers,
      typeof flareConfig.mcp === "object" ? flareConfig.mcp : undefined,
    )
    const discoveredJobs = findJobFiles(layers)
    const discoveredWorkflows = findWorkflowFiles(layers)
    const discoveredEmail = findEmailHandlerFiles(layers)

    if (discoveredAgents.length > 0) {
      primitiveItems.push({
        status: "pass",
        title: "AI Agents (server/agents/)",
        message: `${discoveredAgents.length} agent(s) discovered: ${discoveredAgents.map((a) => a.name).join(", ")}`,
      })
    }

    if (discoveredTools.length > 0) {
      primitiveItems.push({
        status: "pass",
        title: "Agent Tools (server/tools/)",
        message: `${discoveredTools.length} tool file(s) discovered: ${discoveredTools.map((t) => t.name).join(", ")}`,
      })
    }

    if (discoveredBots.length > 0) {
      primitiveItems.push({
        status: "pass",
        title: "Bot Webhooks (server/bots/)",
        message: `${discoveredBots.length} bot webhook(s) auto-routed: ${discoveredBots.map((b) => `${b.name} (${b.route})`).join(", ")}`,
      })
    }

    if (discoveredMcp.length > 0) {
      primitiveItems.push({
        status: "pass",
        title: "MCP Servers (server/mcp/)",
        message: `${discoveredMcp.length} MCP server(s) mounted: ${discoveredMcp.map((m) => `${m.name} (${m.route})`).join(", ")}`,
      })
    }

    if (discoveredJobs.length > 0) {
      primitiveItems.push({
        status: "pass",
        title: "Background Jobs (server/jobs/)",
        message: `${discoveredJobs.length} job(s) discovered: ${discoveredJobs.map((j) => j.name).join(", ")}`,
      })
    }

    if (discoveredWorkflows.length > 0) {
      primitiveItems.push({
        status: "pass",
        title: "Workflows (server/workflows/)",
        message: `${discoveredWorkflows.length} workflow(s) discovered: ${discoveredWorkflows.map((w) => w.name).join(", ")}`,
      })
    }

    if (discoveredEmail.length > 0) {
      primitiveItems.push({
        status: "pass",
        title: "Email Handlers (server/email/)",
        message: `${discoveredEmail.length} inbound email handler(s) discovered: ${discoveredEmail.map((e) => basename(e)).join(", ")}`,
      })
    }

    if (primitiveItems.length > 0) {
      categories.push({
        title: "Zero-Config Edge Primitives & AI",
        icon: "🤖",
        items: primitiveItems,
      })
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Output Rendering
    // ─────────────────────────────────────────────────────────────────────────────
    let passCount = 0
    let warnCount = 0
    let failCount = 0

    for (const cat of categories) {
      console.log(`\n${cat.icon} ${cat.title}`)
      console.log("─".repeat(50))

      for (const item of cat.items) {
        let badge = ""
        if (item.status === "pass") {
          badge = "  ✓"
          passCount++
        } else if (item.status === "warn") {
          badge = "  ⚠️ "
          warnCount++
        } else if (item.status === "fail") {
          badge = "  ❌"
          failCount++
        } else {
          badge = "  ℹ "
        }

        console.log(`${badge} [${item.title}] ${item.message}`)
        if (item.help && (item.status === "warn" || item.status === "fail")) {
          console.log(`     👉 ${item.help}`)
        }
      }
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Summary
    // ─────────────────────────────────────────────────────────────────────────────
    console.log(`\n` + "═".repeat(50))
    console.log(
      `📊 Doctor Summary: ${passCount} passed, ${warnCount} warning(s), ${failCount} error(s)`,
    )

    if (failCount > 0) {
      console.log(
        `\n❌ [flare doctor] Found ${failCount} critical error(s) that should be resolved before deployment.`,
      )
      process.exit(1)
    } else if (warnCount > 0) {
      console.log(
        `\n⚠️  [flare doctor] System is operational with ${warnCount} recommendation(s). Review above.`,
      )
    } else {
      console.log(`\n✨ [flare doctor] Everything is healthy and ready to go!`)
    }
  },
})
