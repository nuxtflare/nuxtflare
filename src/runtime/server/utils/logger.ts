export type LogLevel = "info" | "warn" | "error"

export interface StructuredLogEvent {
  ts: number
  reqId: string
  level: LogLevel
  method?: string
  route?: string
  status?: number
  durationMs: number
  userId?: string
  tenantId?: string
  country?: string
  meta?: Record<string, unknown>
  error?: {
    name: string
    message: string
    stack?: string
  }
}

export interface RequestLogger {
  /** Unique request correlation ID. */
  readonly reqId: string
  /** Attach structured key-value fields to this request's wide log event. */
  set: (fields: Record<string, unknown>) => void
  /** Record an error object (name, message, stack) on this request's wide log event. */
  error: (err: unknown) => void
  /** Build the finalized wide-event log object with computed `durationMs` and `level`. */
  build: (overrides?: { status?: number; level?: LogLevel }) => StructuredLogEvent
  /** Flush the structured wide-event JSON line to stdout/stderr (or custom sink). */
  flush: (overrides?: { status?: number; level?: LogLevel }) => StructuredLogEvent
}

const LOG_CONTEXT_KEY = "__flareRequestLog"

function normalizeError(err: unknown): { name: string; message: string; stack?: string } {
  if (err instanceof Error) {
    return {
      name: err.name || "Error",
      message: err.message,
      stack: err.stack,
    }
  }
  return {
    name: "Error",
    message: typeof err === "string" ? err : String(err),
  }
}

/** Creates a standalone structured wide-event request logger. */
export function createRequestLog(
  init?: Partial<
    Pick<StructuredLogEvent, "reqId" | "method" | "route" | "userId" | "tenantId" | "country">
  >,
  sink?: (event: StructuredLogEvent) => void,
): RequestLogger {
  const startedAt = Date.now()
  const reqId = init?.reqId || `req_${crypto.randomUUID().slice(0, 16)}`
  const meta: Record<string, unknown> = {}
  let recordedError: StructuredLogEvent["error"] | undefined
  let userId = init?.userId
  let tenantId = init?.tenantId

  const logger: RequestLogger = {
    reqId,
    set(fields) {
      for (const [k, v] of Object.entries(fields)) {
        if (k === "userId" && typeof v === "string") {
          userId = v
        } else if (k === "tenantId" && typeof v === "string") {
          tenantId = v
        } else {
          meta[k] = v
        }
      }
    },
    error(err) {
      recordedError = normalizeError(err)
    },
    build(overrides) {
      const status = overrides?.status
      const derivedLevel: LogLevel =
        overrides?.level ??
        (recordedError || (status !== undefined && status >= 500)
          ? "error"
          : status !== undefined && status >= 400
            ? "warn"
            : "info")

      const entry: StructuredLogEvent = {
        ts: Date.now(),
        reqId,
        level: derivedLevel,
        durationMs: Math.max(0, Date.now() - startedAt),
      }
      if (init?.method) entry.method = init.method
      if (init?.route) entry.route = init.route
      if (status !== undefined) entry.status = status
      if (userId) entry.userId = userId
      if (tenantId) entry.tenantId = tenantId
      if (init?.country) entry.country = init.country
      if (Object.keys(meta).length > 0) entry.meta = { ...meta }
      if (recordedError) entry.error = recordedError
      return entry
    },
    flush(overrides) {
      const entry = logger.build(overrides)
      if (sink) {
        sink(entry)
      } else {
        const line = JSON.stringify(entry)
        if (entry.level === "error") {
          console.error(line)
        } else if (entry.level === "warn") {
          console.warn(line)
        } else {
          console.log(line)
        }
      }
      return entry
    },
  }

  return logger
}

/** Retrieves (or lazily attaches) the request-scoped wide-event logger on a Nitro/H3 event. */
export function useLog(event?: any): RequestLogger {
  if (event?.context?.[LOG_CONTEXT_KEY]) {
    return event.context[LOG_CONTEXT_KEY] as RequestLogger
  }

  const req = event?.node?.req
  const headers = req?.headers || {}
  const getHeader = (name: string): string | undefined => {
    const val = headers[name]
    return Array.isArray(val) ? val[0] : val
  }

  const rawUrl: string | undefined = req?.url || event?.path
  const route = rawUrl ? rawUrl.split("?")[0] : undefined
  const authUser = event?.context?.auth?.user || event?.context?.session?.user
  const tenant = event?.context?.tenant

  const logger = createRequestLog({
    reqId: getHeader("cf-ray") || getHeader("x-request-id"),
    method: req?.method || event?.method,
    route,
    userId: authUser?.id ? String(authUser.id) : undefined,
    tenantId: tenant?.id ? String(tenant.id) : undefined,
    country: getHeader("cf-ipcountry"),
  })

  if (event?.context) {
    event.context[LOG_CONTEXT_KEY] = logger
  }

  return logger
}
