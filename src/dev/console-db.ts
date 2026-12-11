import { spawn } from "node:child_process"
import { existsSync, readdirSync, writeFileSync } from "node:fs"
import { createConnection } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { Nuxt } from "@nuxt/schema"
import { relative } from "pathe"

import type { FlareOptions } from "../types"
import { discoverDatabases, type DiscoveredDatabase } from "../utils/drizzle"
import { getConsoleDevEnv } from "./console-proxy"

interface DevD1PreparedStatement {
  bind(...values: unknown[]): DevD1PreparedStatement
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; meta?: Record<string, unknown> }>
  first<T = Record<string, unknown>>(): Promise<T | null>
}

interface DevD1Database {
  prepare(query: string): DevD1PreparedStatement
}

let activeStudioProcess: { pid?: number; port: number; binding: string } | null = null

function isPortListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port })
    const timer = setTimeout(() => {
      socket.destroy()
      resolve(false)
    }, 300)
    socket.once("connect", () => {
      clearTimeout(timer)
      socket.destroy()
      resolve(true)
    })
    socket.once("error", () => {
      clearTimeout(timer)
      resolve(false)
    })
  })
}

function getDiscoveredDbs(nuxt: Nuxt, options: FlareOptions): DiscoveredDatabase[] {
  const layers = (nuxt.options as unknown as { _layers?: unknown[] })._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  return discoverDatabases(layers as any, options)
}

interface MigrationStatusItem {
  name: string
  binding: string
  dialect: string
  migrationsDir: string
  sqlFiles: string[]
  applied: Array<{ id: number; hash: string; created_at: number }>
  pendingCount: number
  lockedBy: string | null
  lockExpiresAt: number | null
  status: "up_to_date" | "pending" | "no_migrations"
}

async function getMigrationsStatus(
  discovered: DiscoveredDatabase[],
  env: Record<string, unknown>,
  rootDir: string,
): Promise<MigrationStatusItem[]> {
  const items: MigrationStatusItem[] = []

  for (const d of discovered) {
    const sqlFiles = existsSync(d.migrationsDir)
      ? readdirSync(d.migrationsDir)
          .filter((f) => f.endsWith(".sql"))
          .sort()
      : []

    let applied: Array<{ id: number; hash: string; created_at: number }> = []
    let lockedBy: string | null = null
    let lockExpiresAt: number | null = null

    const d1 = env[d.binding] as DevD1Database | undefined
    if (d1 && typeof d1.prepare === "function") {
      try {
        const res = await d1
          .prepare("SELECT id, hash, created_at FROM __drizzle_migrations ORDER BY created_at DESC")
          .all<{ id: number; hash: string; created_at: number }>()
        applied = res.results || []
      } catch {
        // __drizzle_migrations table does not exist yet
      }

      try {
        const lockRow = await d1
          .prepare("SELECT holder, expires_at FROM _flare_migration_lock LIMIT 1")
          .first<{ holder: string; expires_at: number }>()
        if (lockRow && Number(lockRow.expires_at) > Date.now()) {
          lockedBy = lockRow.holder
          lockExpiresAt = Number(lockRow.expires_at)
        }
      } catch {
        // Lock table does not exist yet
      }
    }

    const pendingCount = Math.max(0, sqlFiles.length - applied.length)
    const status: MigrationStatusItem["status"] =
      sqlFiles.length === 0 ? "no_migrations" : pendingCount > 0 ? "pending" : "up_to_date"

    items.push({
      name: d.name,
      binding: d.binding,
      dialect: d.dialect || "sqlite",
      migrationsDir: relative(rootDir, d.migrationsDir).replace(/\\/g, "/") || ".",
      sqlFiles,
      applied,
      pendingCount,
      lockedBy,
      lockExpiresAt,
      status,
    })
  }

  return items
}

async function readRequestJson(event: any): Promise<Record<string, unknown>> {
  if (event?.req && typeof event.req.json === "function") {
    return (await event.req.json()) as Record<string, unknown>
  }
  if (event?.request && typeof event.request.json === "function") {
    return (await event.request.json()) as Record<string, unknown>
  }
  return {}
}

function findLocalD1SqliteFile(rootDir: string): string | null {
  const d1Dir = join(rootDir, ".wrangler", "state", "v3", "d1", "miniflare-D1DatabaseObject")
  if (!existsSync(d1Dir)) return null
  const files = readdirSync(d1Dir).filter((f) => f.endsWith(".sqlite"))
  if (files.length === 0) return null
  return join(d1Dir, files[0]!)
}

function findDrizzleKitBin(rootDir: string): string | null {
  const binName = process.platform === "win32" ? "drizzle-kit.cmd" : "drizzle-kit"
  const candidates = [
    join(rootDir, "node_modules", ".bin", binName),
    join(rootDir, "..", "node_modules", ".bin", binName),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

export async function handleConsoleDbRequest(
  event: any,
  nuxt: Nuxt,
  options: FlareOptions,
): Promise<Record<string, unknown>> {
  const rawUrl = event?.req?.url || event?.request?.url || event?.path || "/"
  const url = new URL(rawUrl, "http://localhost")
  const method = String(
    event?.req?.method || event?.request?.method || event?.method || "GET",
  ).toUpperCase()

  const discovered = getDiscoveredDbs(nuxt, options)
  const databases = discovered.map((d) => ({
    name: d.name,
    binding: d.binding,
    isPrimary: d.isPrimary,
    dialect: d.dialect || "sqlite",
  }))

  if (databases.length === 0) {
    return {
      databases: [],
      binding: null,
      tables: [],
      studio: activeStudioProcess,
    }
  }

  const { env, error: envError } = await getConsoleDevEnv(nuxt, options)

  if (method === "GET") {
    const requestedBinding = url.searchParams.get("binding") || databases[0]!.binding
    const d1 = env[requestedBinding] as DevD1Database | undefined

    if (!d1 || typeof d1.prepare !== "function") {
      return {
        databases,
        binding: requestedBinding,
        tables: [],
        studio: activeStudioProcess,
        error: envError || `D1 binding "${requestedBinding}" is not active in dev proxy yet.`,
      }
    }

    const tablesRes = await d1
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all<{ name: string }>()
    const tables = (tablesRes.results || []).map((r) => r.name)

    const requestedTable = url.searchParams.get("table")
    if (requestedTable) {
      if (!tables.includes(requestedTable)) {
        return {
          databases,
          binding: requestedBinding,
          tables,
          studio: activeStudioProcess,
          error: `Table "${requestedTable}" not found.`,
        }
      }

      const safeTable = `"${requestedTable.replace(/"/g, '""')}"`
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 50), 1), 200)
      const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0)

      const colsRes = await d1.prepare(`PRAGMA table_info(${safeTable})`).all<{
        name: string
        type: string
        pk: number
        notnull: number
      }>()
      const countRes = await d1.prepare(`SELECT COUNT(*) AS count FROM ${safeTable}`).first<{
        count: number
      }>()
      const rowsRes = await d1
        .prepare(`SELECT * FROM ${safeTable} LIMIT ? OFFSET ?`)
        .bind(limit, offset)
        .all()

      return {
        databases,
        binding: requestedBinding,
        tables,
        table: requestedTable,
        columns: colsRes.results || [],
        rows: rowsRes.results || [],
        total: Number(countRes?.count ?? 0),
        limit,
        offset,
        studio: activeStudioProcess,
      }
    }

    const migrations = await getMigrationsStatus(discovered, env, nuxt.options.rootDir)

    return {
      databases,
      binding: requestedBinding,
      tables,
      migrations,
      studio: activeStudioProcess,
    }
  }

  if (method === "POST") {
    const body = await readRequestJson(event)
    const action = String(body.action || "query")
    const bindingName = String(body.binding || databases[0]!.binding)

    if (action === "launch-studio") {
      const studioPort = activeStudioProcess?.port || 4983
      if (activeStudioProcess || (await isPortListening(studioPort))) {
        activeStudioProcess = activeStudioProcess || {
          port: studioPort,
          binding: bindingName,
        }
        return {
          ok: true,
          url: `https://local.drizzle.studio/?port=${studioPort}`,
          localUrl: `http://localhost:${studioPort}`,
          port: studioPort,
          alreadyRunning: true,
        }
      }

      const sqliteFile = findLocalD1SqliteFile(nuxt.options.rootDir)
      if (!sqliteFile) {
        return {
          ok: false,
          error:
            "No local D1 SQLite file found under .wrangler/state/v3/d1/. Run a query or migration first so Wrangler creates the local database file.",
        }
      }

      const drizzleBin = findDrizzleKitBin(nuxt.options.rootDir)
      if (!drizzleBin) {
        return {
          ok: false,
          error:
            "drizzle-kit binary not found in node_modules/.bin. Install drizzle-kit or run `npx drizzle-kit studio` in your terminal.",
        }
      }

      const port = 4983
      const tempConfigPath = join(tmpdir(), `flare-drizzle-studio-${Date.now()}.cjs`)
      writeFileSync(
        tempConfigPath,
        `module.exports = { dialect: "sqlite", dbCredentials: { url: ${JSON.stringify(`file:${sqliteFile}`)} } };\n`,
        "utf8",
      )

      const child = spawn(
        drizzleBin,
        ["studio", "--port", String(port), "--config", tempConfigPath],
        {
          cwd: nuxt.options.rootDir,
          detached: true,
          stdio: "ignore",
          shell: process.platform === "win32",
        },
      )
      child.unref()

      activeStudioProcess = {
        pid: child.pid,
        port,
        binding: bindingName,
      }

      return {
        ok: true,
        url: `https://local.drizzle.studio/?port=${port}`,
        localUrl: `http://localhost:${port}`,
        port,
        pid: child.pid,
      }
    }

    const sql = String(body.sql || "").trim()
    if (!sql) {
      return { ok: false, error: "SQL query is required." }
    }

    if (/\b(DROP|DELETE|TRUNCATE|ALTER)\b/i.test(sql) && body.confirm !== true) {
      return {
        ok: false,
        requiresConfirm: true,
        warning:
          "Destructive SQL statement detected (DROP / DELETE / TRUNCATE / ALTER). Pass confirm: true to execute.",
      }
    }

    const d1 = env[bindingName] as DevD1Database | undefined
    if (!d1 || typeof d1.prepare !== "function") {
      return { ok: false, error: envError || `D1 binding "${bindingName}" not found.` }
    }

    try {
      const res = await d1.prepare(sql).all()
      return {
        ok: true,
        binding: bindingName,
        results: res.results || [],
        meta: res.meta || {},
      }
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "SQL execution failed",
      }
    }
  }

  return { ok: false, error: `Unsupported method: ${method}` }
}
