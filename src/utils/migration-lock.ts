import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"

import { dirname, resolve } from "pathe"

import { resolveBinaryPath, spawnBinSync } from "./pkg.js"

export interface MigrationLockInfo {
  token: string
  holder: string
  acquiredAt: number
  expiresAt: number
  heartbeatAt?: number
  database: string
  remote?: boolean
}

export interface AcquireMigrationLockOptions {
  cwd?: string
  ttl?: string | number
  token?: string
  holder?: string
  remote?: boolean
  wranglerConfigPath?: string | null
  execPath?: string
  waitForLockSec?: number
  forceUnlock?: boolean
  forceConfirmed?: boolean
  heartbeatIntervalMs?: number
  remoteExecutor?: RemoteD1Executor
}

export interface ReleaseMigrationLockOptions {
  cwd?: string
  remote?: boolean
  wranglerConfigPath?: string | null
  execPath?: string
  remoteExecutor?: RemoteD1Executor
}

export interface ForceUnlockOptions extends ReleaseMigrationLockOptions {
  forceConfirmed?: boolean
  livenessThresholdMs?: number
}

export interface ForceUnlockResult {
  unlocked: boolean
  activeHolder?: MigrationLockInfo
  error?: string
  stale?: boolean
}

export interface MigrationLockResult {
  acquired: boolean
  lock?: MigrationLockInfo
  error?: string
}

export interface RemoteD1ExecuteResult {
  success: boolean
  results?: any[]
  error?: string
}

export type RemoteD1Executor = (
  dbName: string,
  sql: string,
  options?: { cwd?: string; wranglerConfigPath?: string | null; execPath?: string },
) => Promise<RemoteD1ExecuteResult>

export interface HeartbeatHandle {
  stop: () => void
  isAlive: () => boolean
}

// In-memory fallback / testing lock registry
const inMemoryLocks = new Map<string, MigrationLockInfo>()
const activeHeartbeats = new Map<string, HeartbeatHandle>()

let activeRemoteExecutor: RemoteD1Executor | null = null

/** Injects a custom remote D1 executor (used for test isolation or custom environments). */
export function setRemoteD1Executor(executor: RemoteD1Executor | null): void {
  activeRemoteExecutor = executor
}

export function getActiveRemoteExecutor(): RemoteD1Executor {
  return activeRemoteExecutor || defaultRemoteD1Executor
}

/**
 * Parses duration strings into milliseconds (e.g. "10m", "300s", "1h", 60000). Defaults to 10
 * minutes (600,000ms). Minimum clamped to 1,000ms.
 */
export function parseLockDuration(duration?: string | number): number {
  if (typeof duration === "number") return Math.max(1000, duration)
  if (!duration || typeof duration !== "string") return 600_000 // 10 minutes default

  const str = duration.trim().toLowerCase()
  const match = str.match(/^([\d.]+)\s*([a-z]+)$/)
  if (!match) {
    const num = Number(str)
    return isNaN(num) ? 600_000 : Math.max(1000, num)
  }

  const val = parseFloat(match[1]!)
  const unit = match[2]!

  switch (unit) {
    case "ms":
    case "millisecond":
    case "milliseconds":
      return Math.round(val)
    case "s":
    case "sec":
    case "secs":
    case "second":
    case "seconds":
      return Math.round(val * 1000)
    case "m":
    case "min":
    case "mins":
    case "minute":
    case "minutes":
      return Math.round(val * 60 * 1000)
    case "h":
    case "hr":
    case "hrs":
    case "hour":
    case "hours":
      return Math.round(val * 3600 * 1000)
    case "d":
    case "day":
    case "days":
      return Math.round(val * 86400 * 1000)
    default:
      return Math.max(1000, Math.round(val))
  }
}

/** Escapes single quotes for SQLite string literals. */
export function escapeSql(str: string): string {
  return str.replace(/'/g, "''")
}

/** Extracts and parses JSON payload from wrangler stdout. */
export function parseWranglerJson(stdout: string): any {
  if (!stdout) return null
  const trimmed = stdout.trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    const startIdx = trimmed.search(/[[{]/)
    const endIdx = Math.max(trimmed.lastIndexOf("]"), trimmed.lastIndexOf("}"))
    if (startIdx !== -1 && endIdx > startIdx) {
      try {
        return JSON.parse(trimmed.slice(startIdx, endIdx + 1))
      } catch {}
    }
    return null
  }
}

/** Default remote D1 executor using Cloudflare Wrangler CLI. */
export async function defaultRemoteD1Executor(
  dbName: string,
  sql: string,
  options: { cwd?: string; wranglerConfigPath?: string | null; execPath?: string } = {},
): Promise<RemoteD1ExecuteResult> {
  const cwd = resolve(process.cwd(), options.cwd || ".")
  const execPath =
    options.execPath ||
    resolveBinaryPath("wrangler", cwd) ||
    (process.platform === "win32" ? "wrangler.cmd" : "wrangler")

  const args = ["d1", "execute", dbName, "--remote", "--command", sql, "--json"]
  if (options.wranglerConfigPath) {
    args.push("-c", options.wranglerConfigPath)
  }

  try {
    const res = spawnBinSync(execPath, args, { cwd, encoding: "utf8" })
    if (res.status !== 0) {
      return {
        success: false,
        error: res.stderr || res.stdout || `wrangler exited with code ${res.status}`,
      }
    }

    const parsed = parseWranglerJson(res.stdout || "")
    if (!parsed) {
      return {
        success: false,
        error: `Failed to parse wrangler JSON output: ${res.stdout || res.stderr}`,
      }
    }

    const resultArray = Array.isArray(parsed) ? parsed : [parsed]
    const lastResult = resultArray[resultArray.length - 1]
    const isSuccess = resultArray.every((r) => r.success !== false)

    return {
      success: isSuccess,
      results: lastResult?.results || [],
      error: isSuccess ? undefined : lastResult?.error || "D1 command failed",
    }
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || String(err),
    }
  }
}

/** Returns the lock file path for a database in the working directory. */
function getLockFilePath(dbName: string, cwd: string): string {
  const sanitized = dbName.replace(/[^a-zA-Z0-9_-]/g, "_")
  const primaryPath = resolve(cwd, ".wrangler/state", `.migration_${sanitized}.lock`)
  if (existsSync(dirname(primaryPath))) {
    return primaryPath
  }
  return resolve(cwd, ".nuxt", `.migration_${sanitized}.lock`)
}

/** Reads the active file-based migration lock, pruning if expired. */
function readFileLock(lockFile: string): MigrationLockInfo | null {
  if (!existsSync(lockFile)) return null
  try {
    const content = readFileSync(lockFile, "utf8")
    const lock: MigrationLockInfo = JSON.parse(content)
    if (lock.expiresAt && Date.now() > lock.expiresAt) {
      try {
        rmSync(lockFile, { force: true })
      } catch {}
      return null
    }
    return lock
  } catch {
    return null
  }
}

/** Writes a file-based migration lock. */
function writeFileLock(lockFile: string, lock: MigrationLockInfo): void {
  try {
    const dir = dirname(lockFile)
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
    writeFileSync(lockFile, JSON.stringify(lock, null, 2), "utf8")
  } catch {}
}

/** Removes a file-based migration lock. */
function removeFileLock(lockFile: string): void {
  try {
    if (existsSync(lockFile)) {
      rmSync(lockFile, { force: true })
    }
  } catch {}
}

function getDefaultHolder(): string {
  const host = hostname()
  const pid = process.pid
  const ciRunId = process.env.GITHUB_RUN_ID || process.env.CI_JOB_ID || process.env.BUILD_ID
  if (ciRunId) {
    return `${host} (CI #${ciRunId}, PID ${pid})`
  }
  return `${host} (PID ${pid})`
}

/** Renews an active migration lock lease (heartbeat renewal). */
export async function renewMigrationLock(
  dbName: string,
  token: string,
  options: {
    cwd?: string
    remote?: boolean
    ttl?: string | number
    wranglerConfigPath?: string | null
    execPath?: string
    remoteExecutor?: RemoteD1Executor
  } = {},
): Promise<boolean> {
  const now = Date.now()
  const ttlMs = parseLockDuration(options.ttl)
  const newExpiresAt = now + ttlMs

  const lockKey = `${dbName}:${options.remote ? "remote" : "local"}`
  const memLock = inMemoryLocks.get(lockKey)
  if (memLock && memLock.token === token) {
    memLock.expiresAt = newExpiresAt
    memLock.heartbeatAt = now
  }

  if (options.remote) {
    const executor = options.remoteExecutor || getActiveRemoteExecutor()
    const sql = `UPDATE _flare_migration_lock SET heartbeat_at = ${now}, expires_at = ${newExpiresAt} WHERE id = '${escapeSql(dbName)}' AND token = '${escapeSql(token)}';`
    const res = await executor(dbName, sql, {
      cwd: options.cwd,
      wranglerConfigPath: options.wranglerConfigPath,
      execPath: options.execPath,
    })
    return res.success
  } else {
    const cwd = resolve(process.cwd(), options.cwd || ".")
    const lockFile = getLockFilePath(dbName, cwd)
    const fileLock = readFileLock(lockFile)
    if (fileLock && fileLock.token === token) {
      fileLock.expiresAt = newExpiresAt
      fileLock.heartbeatAt = now
      writeFileLock(lockFile, fileLock)
      return true
    }
    return false
  }
}

/** Starts a background heartbeat timer that periodically renews the migration lock. */
export function startMigrationHeartbeat(
  dbName: string,
  token: string,
  options: {
    cwd?: string
    remote?: boolean
    ttl?: string | number
    intervalMs?: number
    wranglerConfigPath?: string | null
    execPath?: string
    remoteExecutor?: RemoteD1Executor
    onHeartbeatError?: (err: any) => void
  } = {},
): HeartbeatHandle {
  const ttlMs = parseLockDuration(options.ttl)
  // Heartbeat interval: min 5s, max 30s, or 1/10th of TTL
  const intervalMs = options.intervalMs || Math.min(30_000, Math.max(5_000, Math.floor(ttlMs / 10)))

  let alive = true
  const timer = setInterval(async () => {
    if (!alive) return
    try {
      await renewMigrationLock(dbName, token, {
        cwd: options.cwd,
        remote: options.remote,
        ttl: options.ttl,
        wranglerConfigPath: options.wranglerConfigPath,
        execPath: options.execPath,
        remoteExecutor: options.remoteExecutor,
      })
    } catch (err) {
      options.onHeartbeatError?.(err)
    }
  }, intervalMs)

  if (timer.unref) {
    timer.unref()
  }

  const handle: HeartbeatHandle = {
    stop: () => {
      alive = false
      clearInterval(timer)
      activeHeartbeats.delete(token)
    },
    isAlive: () => alive,
  }

  activeHeartbeats.set(token, handle)
  return handle
}

export function stopActiveHeartbeat(token: string): void {
  const hb = activeHeartbeats.get(token)
  if (hb) {
    hb.stop()
  }
}

/**
 * Attempts to acquire a distributed migration lock for a database. Supports both local file-based
 * locking and true remote atomic D1 locking.
 */
export async function acquireMigrationLock(
  dbName: string,
  options: AcquireMigrationLockOptions = {},
): Promise<MigrationLockResult> {
  const cwd = resolve(process.cwd(), options.cwd || ".")
  const ttlMs = parseLockDuration(options.ttl)
  const token = options.token || crypto.randomUUID()
  const holder = options.holder || getDefaultHolder()
  const now = Date.now()
  const expiresAt = now + ttlMs

  const lockKey = `${dbName}:${options.remote ? "remote" : "local"}`

  // 1. Force unlock if requested
  if (options.forceUnlock) {
    const forceRes = await safeForceUnlockMigration(dbName, {
      cwd,
      remote: options.remote,
      forceConfirmed: options.forceConfirmed,
      wranglerConfigPath: options.wranglerConfigPath,
      execPath: options.execPath,
      remoteExecutor: options.remoteExecutor,
    })
    if (!forceRes.unlocked) {
      return {
        acquired: false,
        error: forceRes.error,
        lock: forceRes.activeHolder,
      }
    }
  }

  // 2. Local mode: check in-memory + file-based lock
  if (!options.remote) {
    // Check in-memory lock registry
    const memLock = inMemoryLocks.get(lockKey)
    if (memLock && memLock.expiresAt > now) {
      return {
        acquired: false,
        lock: memLock,
        error: `Migration lock is currently held by "${memLock.holder}" until ${new Date(memLock.expiresAt).toLocaleTimeString()}`,
      }
    } else if (memLock) {
      inMemoryLocks.delete(lockKey)
    }

    const lockFile = getLockFilePath(dbName, cwd)
    const fileLock = readFileLock(lockFile)
    if (fileLock && fileLock.expiresAt > now) {
      return {
        acquired: false,
        lock: fileLock,
        error: `Migration lock is currently held by "${fileLock.holder}" until ${new Date(fileLock.expiresAt).toLocaleTimeString()}`,
      }
    }

    const newLock: MigrationLockInfo = {
      token,
      holder,
      acquiredAt: now,
      expiresAt,
      heartbeatAt: now,
      database: dbName,
      remote: false,
    }

    writeFileLock(lockFile, newLock)
    inMemoryLocks.set(lockKey, newLock)
    startMigrationHeartbeat(dbName, token, {
      cwd,
      remote: false,
      ttl: options.ttl,
      intervalMs: options.heartbeatIntervalMs,
    })

    return {
      acquired: true,
      lock: newLock,
    }
  }

  // 3. Remote mode: Atomic D1 UPSERT lock
  const executor = options.remoteExecutor || getActiveRemoteExecutor()

  const atomicLockSql = [
    `CREATE TABLE IF NOT EXISTS _flare_migration_lock (`,
    `  id TEXT PRIMARY KEY,`,
    `  token TEXT NOT NULL,`,
    `  holder TEXT NOT NULL,`,
    `  acquired_at INTEGER NOT NULL,`,
    `  expires_at INTEGER NOT NULL,`,
    `  heartbeat_at INTEGER NOT NULL`,
    `);`,
    `INSERT INTO _flare_migration_lock (id, token, holder, acquired_at, expires_at, heartbeat_at)`,
    `VALUES ('${escapeSql(dbName)}', '${escapeSql(token)}', '${escapeSql(holder)}', ${now}, ${expiresAt}, ${now})`,
    `ON CONFLICT(id) DO UPDATE SET`,
    `  token = excluded.token,`,
    `  holder = excluded.holder,`,
    `  acquired_at = excluded.acquired_at,`,
    `  expires_at = excluded.expires_at,`,
    `  heartbeat_at = excluded.heartbeat_at`,
    `WHERE _flare_migration_lock.expires_at <= ${now};`,
    `SELECT id, token, holder, acquired_at, expires_at, heartbeat_at`,
    `FROM _flare_migration_lock`,
    `WHERE id = '${escapeSql(dbName)}';`,
  ].join("\n")

  const res = await executor(dbName, atomicLockSql, {
    cwd,
    wranglerConfigPath: options.wranglerConfigPath,
    execPath: options.execPath,
  })

  if (!res.success) {
    return {
      acquired: false,
      error: `Failed to acquire remote migration lock on D1 database "${dbName}": ${res.error}`,
    }
  }

  const row = res.results?.[0]
  if (row && row.token === token) {
    const lock: MigrationLockInfo = {
      token,
      holder,
      acquiredAt: now,
      expiresAt,
      heartbeatAt: now,
      database: dbName,
      remote: true,
    }
    inMemoryLocks.set(lockKey, lock)

    startMigrationHeartbeat(dbName, token, {
      cwd,
      remote: true,
      ttl: options.ttl,
      intervalMs: options.heartbeatIntervalMs,
      wranglerConfigPath: options.wranglerConfigPath,
      execPath: options.execPath,
      remoteExecutor: options.remoteExecutor,
    })

    return {
      acquired: true,
      lock,
    }
  }

  // Lock is held by another process
  const activeHolder = row
    ? {
        token: row.token,
        holder: row.holder,
        acquiredAt: row.acquired_at,
        expiresAt: row.expires_at,
        heartbeatAt: row.heartbeat_at,
        database: dbName,
        remote: true,
      }
    : undefined

  const heartbeatAgeSec = row
    ? Math.max(0, Math.round((now - (row.heartbeat_at || row.acquired_at)) / 1000))
    : 0
  const remainingSec = row ? Math.max(0, Math.round((row.expires_at - now) / 1000)) : 0

  return {
    acquired: false,
    lock: activeHolder,
    error: `Remote migration lock for "${dbName}" is held by "${row?.holder || "unknown"}". Last heartbeat was ${heartbeatAgeSec}s ago; lease expires in ${remainingSec}s.`,
  }
}

/** Releases a migration lock for a database using the acquired token. */
export async function releaseMigrationLock(
  dbName: string,
  token: string,
  options: ReleaseMigrationLockOptions = {},
): Promise<boolean> {
  const cwd = resolve(process.cwd(), options.cwd || ".")
  const lockKey = `${dbName}:${options.remote ? "remote" : "local"}`

  stopActiveHeartbeat(token)
  inMemoryLocks.delete(lockKey)

  if (options.remote) {
    const executor = options.remoteExecutor || getActiveRemoteExecutor()
    const deleteSql = `DELETE FROM _flare_migration_lock WHERE id = '${escapeSql(dbName)}' AND token = '${escapeSql(token)}';`
    const res = await executor(dbName, deleteSql, {
      cwd,
      wranglerConfigPath: options.wranglerConfigPath,
      execPath: options.execPath,
    })
    return res.success
  }

  const lockFile = getLockFilePath(dbName, cwd)
  const fileLock = readFileLock(lockFile)
  if (fileLock && (fileLock.token === token || !token)) {
    removeFileLock(lockFile)
    return true
  }

  return true
}

/**
 * Force releases any active migration lock for a database. Returns detailed ForceUnlockResult with
 * liveness diagnostics.
 */
export async function safeForceUnlockMigration(
  dbName: string,
  options: ForceUnlockOptions = {},
): Promise<ForceUnlockResult> {
  const cwd = resolve(process.cwd(), options.cwd || ".")
  const lockKey = `${dbName}:${options.remote ? "remote" : "local"}`
  const now = Date.now()
  const livenessThresholdMs = options.livenessThresholdMs || 60_000 // 60s

  if (options.remote) {
    const executor = options.remoteExecutor || getActiveRemoteExecutor()
    const selectSql = `SELECT id, token, holder, acquired_at, expires_at, heartbeat_at FROM _flare_migration_lock WHERE id = '${escapeSql(dbName)}';`
    const queryRes = await executor(dbName, selectSql, {
      cwd,
      wranglerConfigPath: options.wranglerConfigPath,
      execPath: options.execPath,
    })

    const row = queryRes.results?.[0]
    if (row && row.expires_at > now) {
      const heartbeatAt = row.heartbeat_at || row.acquired_at
      const heartbeatAgeMs = now - heartbeatAt
      const isAlive = heartbeatAgeMs < livenessThresholdMs

      if (isAlive && !options.forceConfirmed) {
        return {
          unlocked: false,
          activeHolder: {
            token: row.token,
            holder: row.holder,
            acquiredAt: row.acquired_at,
            expiresAt: row.expires_at,
            heartbeatAt: row.heartbeat_at,
            database: dbName,
            remote: true,
          },
          error: `Active remote migration in flight: Holder "${row.holder}" sent a heartbeat ${Math.max(1, Math.round(heartbeatAgeMs / 1000))}s ago (acquired ${Math.round((now - row.acquired_at) / 1000)}s ago). Refusing to force-unlock active migration without --force.`,
        }
      }
    }

    const deleteSql = `DELETE FROM _flare_migration_lock WHERE id = '${escapeSql(dbName)}';`
    await executor(dbName, deleteSql, {
      cwd,
      wranglerConfigPath: options.wranglerConfigPath,
      execPath: options.execPath,
    })

    inMemoryLocks.delete(lockKey)
    if (row?.token) {
      stopActiveHeartbeat(row.token)
    }

    return {
      unlocked: true,
      stale: row ? now - (row.heartbeat_at || row.acquired_at) >= livenessThresholdMs : true,
    }
  }

  // Local file-based lock
  const lockFile = getLockFilePath(dbName, cwd)
  const fileLock = readFileLock(lockFile)
  if (fileLock && fileLock.expiresAt > now) {
    const heartbeatAt = fileLock.heartbeatAt || fileLock.acquiredAt
    const heartbeatAgeMs = now - heartbeatAt
    const isAlive = heartbeatAgeMs < livenessThresholdMs

    let pidAlive = false
    const pidMatch = fileLock.holder?.match(/PID\s+(\d+)/)
    if (pidMatch && pidMatch[1]) {
      const pid = parseInt(pidMatch[1], 10)
      try {
        process.kill(pid, 0)
        pidAlive = true
      } catch {
        pidAlive = false
      }
    }

    if (isAlive && pidAlive && !options.forceConfirmed) {
      return {
        unlocked: false,
        activeHolder: fileLock,
        error: `Active local migration in flight: Holder "${fileLock.holder}" sent a heartbeat ${Math.max(1, Math.round(heartbeatAgeMs / 1000))}s ago. Refusing to force-unlock active migration without --force.`,
      }
    }
  }

  removeFileLock(lockFile)
  inMemoryLocks.delete(lockKey)
  if (fileLock?.token) {
    stopActiveHeartbeat(fileLock.token)
  }

  return { unlocked: true, stale: true }
}

/**
 * Force releases any active migration lock for a database. Returns boolean for direct backward
 * compatibility.
 */
export async function forceUnlockMigration(
  dbName: string,
  options: ForceUnlockOptions = {},
): Promise<boolean> {
  const result = await safeForceUnlockMigration(dbName, options)
  return result.unlocked
}

/** Returns current lock status for a database, or `null` if unlocked. */
export async function getMigrationLockStatus(
  dbName: string,
  options: {
    cwd?: string
    remote?: boolean
    wranglerConfigPath?: string | null
    execPath?: string
    remoteExecutor?: RemoteD1Executor
  } = {},
): Promise<MigrationLockInfo | null> {
  const cwd = resolve(process.cwd(), options.cwd || ".")
  const lockKey = `${dbName}:${options.remote ? "remote" : "local"}`
  const now = Date.now()

  if (options.remote) {
    const executor = options.remoteExecutor || getActiveRemoteExecutor()
    try {
      const sql = `SELECT id, token, holder, acquired_at, expires_at, heartbeat_at FROM _flare_migration_lock WHERE id = '${escapeSql(dbName)}';`
      const res = await executor(dbName, sql, {
        cwd,
        wranglerConfigPath: options.wranglerConfigPath,
        execPath: options.execPath,
      })
      const row = res.results?.[0]
      if (row && row.expires_at > now) {
        return {
          token: row.token,
          holder: row.holder,
          acquiredAt: row.acquired_at,
          expiresAt: row.expires_at,
          heartbeatAt: row.heartbeat_at,
          database: dbName,
          remote: true,
        }
      }
      return null
    } catch {
      return null
    }
  }

  const memLock = inMemoryLocks.get(lockKey)
  if (memLock && memLock.expiresAt > now) {
    return memLock
  }

  const lockFile = getLockFilePath(dbName, cwd)
  const fileLock = readFileLock(lockFile)
  if (fileLock && fileLock.expiresAt > now) {
    return fileLock
  }

  return null
}

/** Clears all in-memory migration locks and active heartbeats (used during test teardown). */
export function clearMigrationLockStore(): void {
  for (const [, handle] of activeHeartbeats) {
    handle.stop()
  }
  activeHeartbeats.clear()
  inMemoryLocks.clear()
  setRemoteD1Executor(null)
}
