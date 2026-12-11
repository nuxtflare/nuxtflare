/**
 * @file Analytics-query.ts Tier 2 Analytics — Cloudflare Analytics Engine SQL API query wrapper.
 *   Provides pre-built dashboard metric helpers backed by the CF AE HTTP SQL API. CF AE SQL API
 *   endpoint: GET https://api.cloudflare.com/client/v4/accounts/{account_id}/analytics_engine/sql
 *   ?query=SELECT ... Data point schema used by tracker.ts: blob1 = event type ("pageview" | custom
 *   name) blob2 = path blob3 = referrer blob4 = country blob5 = device type blob6 = user agent
 *   blob7 = session fingerprint blob8 = user ID blob9 = metadata JSON (events only) double1 =
 *   response time ms double2 = HTTP status code index1 = site ID
 */

import type {
  AnalyticsRange,
  AnalyticsSummary,
  PageviewSummary,
  AnalyticsTimeSeriesPoint,
  AnalyticsEventRecord,
} from "../../../types"
import { getCloudflareEnv } from "../../bindings"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface QueryAnalyticsOptions {
  /** Cloudflare Account ID. Falls back to env `CLOUDFLARE_ACCOUNT_ID`. */
  accountId?: string
  /** Cloudflare API token with AE read. Falls back to env `CLOUDFLARE_API_TOKEN`. */
  apiToken?: string
  /** Dataset / table name to query (the wrangler dataset name). */
  dataset?: string
}

export interface DashboardOptions extends QueryAnalyticsOptions {
  /** Site ID filter (index1). If omitted, queries across all sites in the dataset. */
  siteId?: string
}

// ─── SQL Helpers ──────────────────────────────────────────────────────────────

/**
 * Escapes a string value for safe interpolation into the Cloudflare Analytics Engine SQL API.
 *
 * The AE SQL API does not support parameterized queries, so raw string interpolation is
 * unavoidable. This function applies the standard SQL single-quote escape (doubling `'`) and
 * additionally strips null bytes and ASCII comment sequences (`--`, `/*`) to prevent injection
 * through comment-based vectors. Callers MUST use this for every user-supplied string interpolated
 * into a query.
 */
function escapeAEString(value: string): string {
  return value
    .replace(/\0/g, "") // strip null bytes
    .replace(/--/g, "") // strip SQL line comments
    .replace(/\/\*/g, "") // strip block comment open
    .replace(/'/g, "''") // escape single quotes (standard SQL)
}

/** Convert a range shorthand to an AE-compatible interval clause. */
function rangeToInterval(range: AnalyticsRange = "7d"): string {
  const map: Record<AnalyticsRange, string> = {
    "1h": "1 HOUR",
    "24h": "24 HOUR",
    "7d": "7 DAY",
    "30d": "30 DAY",
    "90d": "90 DAY",
  }
  return map[range] || "7 DAY"
}

/** Convert range to toStartOfInterval precision. */
function rangeToGranularity(range: AnalyticsRange = "7d"): string {
  if (range === "1h") return "toStartOfFiveMinutes"
  if (range === "24h") return "toStartOfHour"
  return "toStartOfDay"
}

// ─── Core Query Runner ────────────────────────────────────────────────────────

/**
 * Execute a raw SQL query against the Cloudflare Analytics Engine SQL API.
 *
 * @param sql SQL string (supports AE SQL dialect)
 * @param options Account credentials and dataset name
 * @returns Parsed rows as plain objects
 */
export async function queryAnalytics<T = Record<string, unknown>>(
  sql: string,
  options: QueryAnalyticsOptions = {},
): Promise<T[]> {
  const env = getCloudflareEnv()
  const accountId =
    options.accountId ||
    env.CLOUDFLARE_ACCOUNT_ID ||
    env.CF_ACCOUNT_ID ||
    process.env.CLOUDFLARE_ACCOUNT_ID ||
    process.env.CF_ACCOUNT_ID
  const apiToken =
    options.apiToken ||
    env.CLOUDFLARE_API_TOKEN ||
    env.CF_API_TOKEN ||
    process.env.CLOUDFLARE_API_TOKEN ||
    process.env.CF_API_TOKEN

  const isDev = Boolean(
    (import.meta as any).dev ||
    process.env.NODE_ENV === "development" ||
    process.env.NODE_ENV === "test" ||
    env.NODE_ENV === "development",
  )

  if (!accountId || !apiToken) {
    // In dev without credentials — return empty dataset gracefully
    if (isDev) {
      return [] as T[]
    }
    throw new Error(
      "[flare/analytics] Missing Cloudflare credentials. " +
        "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN, or pass them via AnalyticsOptions.",
    )
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/analytics_engine/sql`

  let res: Response
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "text/plain",
      },
      body: sql,
    })
  } catch (err: any) {
    if (isDev) return [] as T[]
    throw new Error(`[flare/analytics] Network error querying AE SQL API: ${err.message}`)
  }

  if (!res.ok) {
    if (isDev) return [] as T[]
    const body = await res.text().catch(() => "")
    throw new Error(`[flare/analytics] AE SQL API error ${res.status}: ${body}`)
  }

  const json = (await res.json()) as { data?: T[]; rows?: number; meta?: unknown }
  return json.data || []
}

export interface AnalyticsDashboard {
  pageviews(range?: AnalyticsRange): Promise<PageviewSummary>
  visitors(range?: AnalyticsRange): Promise<number>
  topPages(limit?: number, range?: AnalyticsRange): Promise<Array<{ path: string; views: number }>>
  topReferrers(
    limit?: number,
    range?: AnalyticsRange,
  ): Promise<Array<{ referrer: string; count: number }>>
  countries(
    limit?: number,
    range?: AnalyticsRange,
  ): Promise<Array<{ country: string; count: number }>>
  devices(range?: AnalyticsRange): Promise<{ mobile: number; desktop: number; bot: number }>
  events(name?: string, limit?: number, range?: AnalyticsRange): Promise<AnalyticsEventRecord[]>
  summary(range?: AnalyticsRange): Promise<AnalyticsSummary>
}

// ─── Dashboard Helper Factory ─────────────────────────────────────────────────

/**
 * Creates a set of pre-built analytics dashboard metric helpers. All queries target the fixed
 * schema written by `trackPageview()` / `trackEvent()`.
 *
 * @example
 *   ;```ts
 *   const dash = useAnalyticsDashboard({ accountId, apiToken, dataset: "analytics-prod" })
 *   const { total, series } = await dash.pageviews("7d")
 *   ```
 */
export function useAnalyticsDashboard(options: DashboardOptions = {}): AnalyticsDashboard {
  const dataset = options.dataset || process.env.FLARE_ANALYTICS_DATASET || "analytics"

  const siteFilter = options.siteId ? `AND index1 = '${escapeAEString(options.siteId)}'` : ""

  const query = <T = Record<string, unknown>>(sql: string) => queryAnalytics<T>(sql, options)

  return {
    /**
     * Total pageviews and time-series breakdown.
     *
     * @param range Time range (default: '7d')
     */
    async pageviews(range: AnalyticsRange = "7d"): Promise<PageviewSummary> {
      const interval = rangeToInterval(range)
      const granFn = rangeToGranularity(range)

      const seriesRows = await query<{ date: string; count: number }>(`
        SELECT
          ${granFn}(timestamp) AS date,
          count() AS count
        FROM ${dataset}
        WHERE blob1 = 'pageview'
          AND timestamp > NOW() - INTERVAL '${interval}'
          ${siteFilter}
        GROUP BY date
        ORDER BY date ASC
      `)

      const series: AnalyticsTimeSeriesPoint[] = seriesRows.map((r) => ({
        date: String(r.date),
        count: Number(r.count),
      }))

      const total = series.reduce((s, r) => s + r.count, 0)
      return { total, series }
    },

    /**
     * Unique visitor count (unique session fingerprints).
     *
     * @param range Time range (default: '7d')
     */
    async visitors(range: AnalyticsRange = "7d"): Promise<number> {
      const interval = rangeToInterval(range)

      const rows = await query<{ visitors: number }>(`
        SELECT count(DISTINCT blob7) AS visitors
        FROM ${dataset}
        WHERE blob1 = 'pageview'
          AND timestamp > NOW() - INTERVAL '${interval}'
          ${siteFilter}
      `)

      return Number(rows[0]?.visitors ?? 0)
    },

    /**
     * Top pages by pageview count.
     *
     * @param limit Max results (default: 10)
     * @param range Time range (default: '7d')
     */
    async topPages(
      limit = 10,
      range: AnalyticsRange = "7d",
    ): Promise<Array<{ path: string; views: number }>> {
      const interval = rangeToInterval(range)
      const safeLimit = Math.min(1000, Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 10))

      const rows = await query<{ path: string; views: number }>(`
        SELECT blob2 AS path, count() AS views
        FROM ${dataset}
        WHERE blob1 = 'pageview'
          AND timestamp > NOW() - INTERVAL '${interval}'
          ${siteFilter}
        GROUP BY path
        ORDER BY views DESC
        LIMIT ${safeLimit}
      `)

      return rows.map((r) => ({ path: String(r.path || "/"), views: Number(r.views) }))
    },

    /**
     * Top referrers by visit count.
     *
     * @param limit Max results (default: 10)
     * @param range Time range (default: '7d')
     */
    async topReferrers(
      limit = 10,
      range: AnalyticsRange = "7d",
    ): Promise<Array<{ referrer: string; count: number }>> {
      const interval = rangeToInterval(range)
      const safeLimit = Math.min(1000, Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 10))

      const rows = await query<{ referrer: string; count: number }>(`
        SELECT blob3 AS referrer, count() AS count
        FROM ${dataset}
        WHERE blob1 = 'pageview'
          AND blob3 != ''
          AND timestamp > NOW() - INTERVAL '${interval}'
          ${siteFilter}
        GROUP BY referrer
        ORDER BY count DESC
        LIMIT ${safeLimit}
      `)

      return rows.map((r) => ({ referrer: String(r.referrer), count: Number(r.count) }))
    },

    /**
     * Pageview breakdown by country.
     *
     * @param limit Max results (default: 10)
     * @param range Time range (default: '7d')
     */
    async countries(
      limit = 10,
      range: AnalyticsRange = "7d",
    ): Promise<Array<{ country: string; count: number }>> {
      const interval = rangeToInterval(range)
      const safeLimit = Math.min(1000, Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 10))

      const rows = await query<{ country: string; count: number }>(`
        SELECT blob4 AS country, count() AS count
        FROM ${dataset}
        WHERE blob1 = 'pageview'
          AND timestamp > NOW() - INTERVAL '${interval}'
          ${siteFilter}
        GROUP BY country
        ORDER BY count DESC
        LIMIT ${safeLimit}
      `)

      return rows.map((r) => ({ country: String(r.country || "XX"), count: Number(r.count) }))
    },

    /**
     * Device type breakdown.
     *
     * @param range Time range (default: '7d')
     */
    async devices(
      range: AnalyticsRange = "7d",
    ): Promise<{ mobile: number; desktop: number; bot: number }> {
      const interval = rangeToInterval(range)

      const rows = await query<{ device: string; count: number }>(`
        SELECT blob5 AS device, count() AS count
        FROM ${dataset}
        WHERE blob1 = 'pageview'
          AND timestamp > NOW() - INTERVAL '${interval}'
          ${siteFilter}
        GROUP BY device
      `)

      const result = { mobile: 0, desktop: 0, bot: 0 }
      for (const r of rows) {
        const d = String(r.device) as keyof typeof result
        if (d in result) result[d] = Number(r.count)
      }
      return result
    },

    /**
     * Custom event breakdown.
     *
     * @param name Filter to a specific event name. If omitted, returns all events.
     * @param limit Max results (default: 20)
     * @param range Time range (default: '7d')
     */
    async events(
      name?: string,
      limit = 20,
      range: AnalyticsRange = "7d",
    ): Promise<AnalyticsEventRecord[]> {
      const interval = rangeToInterval(range)
      const safeLimit = Math.min(1000, Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 20))
      const nameFilter = name ? `AND blob1 = '${escapeAEString(name)}'` : "AND blob1 != 'pageview'"

      const rows = await query<{ name: string; count: number; lastSeen: string }>(`
        SELECT
          blob1 AS name,
          count() AS count,
          max(timestamp) AS lastSeen
        FROM ${dataset}
        WHERE timestamp > NOW() - INTERVAL '${interval}'
          ${nameFilter}
          ${siteFilter}
        GROUP BY name
        ORDER BY count DESC
        LIMIT ${safeLimit}
      `)

      return rows.map((r) => ({
        name: String(r.name),
        count: Number(r.count),
        lastSeen: String(r.lastSeen),
      }))
    },

    /**
     * Returns a full KPI summary object — useful for the dashboard overview card. Runs multiple
     * queries in parallel.
     *
     * @param range Time range (default: '7d')
     */
    async summary(range: AnalyticsRange = "7d"): Promise<AnalyticsSummary> {
      const [pvResult, visitors, topPages, topReferrers, countries, devices] = await Promise.all([
        this.pageviews(range),
        this.visitors(range),
        this.topPages(10, range),
        this.topReferrers(10, range),
        this.countries(10, range),
        this.devices(range),
      ])

      return {
        pageviews: pvResult.total,
        visitors,
        topPages,
        topReferrers,
        countries,
        devices,
      }
    },
  }
}
