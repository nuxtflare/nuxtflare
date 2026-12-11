export interface AnalyticsOptions {
  /**
   * Cloudflare Analytics Engine binding name.
   *
   * @default "ANALYTICS"
   */
  binding?: string

  /**
   * Cloudflare Analytics Engine dataset name (used in wrangler.json). Defaults to
   * `<binding-lowercase>-prod` in production, `<binding-lowercase>-local-dev` in dev.
   */
  dataset?: string

  /**
   * Cloudflare Account ID — required for the SQL API (read queries / dashboard). Falls back to
   * `CLOUDFLARE_ACCOUNT_ID` environment variable.
   */
  accountId?: string

  /**
   * Cloudflare API token with Analytics Engine read permissions. Falls back to
   * `CLOUDFLARE_API_TOKEN` environment variable.
   */
  apiToken?: string

  /**
   * Site identifier written to `indexes[0]` on every data point. Useful when a single AE dataset
   * tracks multiple sites. Falls back to the request hostname.
   */
  siteId?: string

  /**
   * Automatically track a pageview on every non-API SSR request via a server middleware.
   *
   * @default true
   */
  autoTrack?: boolean

  /**
   * Base path for the analytics dashboard API routes.
   *
   * @default "/api/analytics"
   */
  path?: string
}

/** Time range shorthand for dashboard queries. */
export type AnalyticsRange = "1h" | "24h" | "7d" | "30d" | "90d"

/** A single time-series bucket returned by AE SQL queries. */
export interface AnalyticsTimeSeriesPoint {
  date: string
  count: number
}

/** Pageview summary returned by the dashboard API. */
export interface PageviewSummary {
  total: number
  series: AnalyticsTimeSeriesPoint[]
}

/** KPI summary returned by `/api/analytics/summary`. */
export interface AnalyticsSummary {
  pageviews: number
  visitors: number
  topPages: Array<{ path: string; views: number }>
  topReferrers: Array<{ referrer: string; count: number }>
  countries: Array<{ country: string; count: number }>
  devices: { mobile: number; desktop: number; bot: number }
}

/** Tracked event record returned by `/api/analytics/events`. */
export interface AnalyticsEventRecord {
  name: string
  count: number
  lastSeen: string
}
