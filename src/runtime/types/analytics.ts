export interface AnalyticsEngineDataPoint {
  /**
   * Up to 1 index string to filter and group events (e.g. user ID, account ID, region). Indexed
   * fields are searchable in the Analytics Engine SQL API.
   */
  indexes?: (string | null)[]

  /**
   * Up to 20 blob (string) values attached to the data point. Use these for dimensions like event
   * type, country, path, browser, etc.
   */
  blobs?: (string | null)[]

  /**
   * Up to 20 double (numeric) values attached to the data point. Use these for measurements like
   * response time, bytes transferred, score, count, etc.
   */
  doubles?: number[]
}

export interface AnalyticsEngineDataset {
  /**
   * Writes a structured data point to the Analytics Engine dataset. Writes are fire-and-forget —
   * they never block a response.
   *
   * @param event The structured data point to write
   */
  writeDataPoint(event: AnalyticsEngineDataPoint): void
}

export interface NuxtFlareAnalytics extends AnalyticsEngineDataset {
  /** Access the raw underlying Cloudflare AnalyticsEngineDataset binding. */
  raw(bindingName?: string): AnalyticsEngineDataset
}
