export interface DevLogEntry {
  id: string
  timestamp: string
  level: "info" | "warn" | "error"
  source: string
  message: string
  durationMs?: number
  status?: number
  details?: Record<string, any>
}

// ─── In-Memory Server Ring Buffer (Dev Only, Max 500 entries) ────────────────
const MAX_DEV_LOGS = 500
const devLogsRingBuffer: DevLogEntry[] = []

export function addDevLog(
  entry: Omit<DevLogEntry, "id" | "timestamp"> & { id?: string; timestamp?: string },
): DevLogEntry {
  const fullEntry: DevLogEntry = {
    id: entry.id || `log_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    timestamp: entry.timestamp || new Date().toISOString(),
    level: entry.level || "info",
    source: entry.source || "nitro",
    message: entry.message,
    durationMs: entry.durationMs,
    status: entry.status,
    details: entry.details,
  }

  devLogsRingBuffer.push(fullEntry)

  // Evict oldest when exceeding max capacity
  if (devLogsRingBuffer.length > MAX_DEV_LOGS) {
    devLogsRingBuffer.shift()
  }

  return fullEntry
}

export function getDevLogs(filter?: {
  level?: string
  search?: string
  source?: string
  limit?: number
}): DevLogEntry[] {
  let list = devLogsRingBuffer.slice()

  if (filter?.level && filter.level !== "all") {
    list = list.filter((l) => l.level === filter.level)
  }

  if (filter?.source && filter.source !== "all") {
    list = list.filter((l) => l.source === filter.source)
  }

  if (filter?.search?.trim()) {
    const q = filter.search.toLowerCase()
    list = list.filter(
      (l) =>
        l.message.toLowerCase().includes(q) ||
        l.source.toLowerCase().includes(q) ||
        String(l.status || "").includes(q),
    )
  }

  if (filter?.limit && filter.limit > 0) {
    list = list.slice(-filter.limit)
  }

  return list
}

export function clearDevLogs(): void {
  devLogsRingBuffer.length = 0
}
