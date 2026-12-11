/**
 * @file Composables/analytics.ts Client-side analytics dashboard composable. Fetches data from the
 *   NuxtFlare analytics API routes registered by `analytics: true`.
 * @example
 *   ;```vue
 *   <script setup>
 *   const { summary, pageviews, loading } = useAnalyticsDashboard()
 *   await fetchSummary('7d')
 *   </script>
 *   ```
 */

import { ref, readonly, type Ref } from "vue"

import type {
  AnalyticsRange,
  AnalyticsSummary,
  PageviewSummary,
  AnalyticsEventRecord,
} from "../../../types"

export type UseAnalyticsReturn = UseAnalyticsDashboardReturn
export interface UseAnalyticsDashboardReturn {
  /** Whether a fetch is in flight. */
  loading: Readonly<Ref<boolean>>
  /** Last error, if any. */
  error: Readonly<Ref<Error | null>>
  /** KPI summary data. */
  summary: Readonly<Ref<AnalyticsSummary | null>>
  /** Pageview time-series data. */
  pageviews: Readonly<Ref<PageviewSummary | null>>
  /** Custom event records. */
  events: Readonly<Ref<AnalyticsEventRecord[]>>
  /** Fetch the KPI summary. */
  fetchSummary: (range?: AnalyticsRange) => Promise<AnalyticsSummary | null>
  /** Fetch pageview time-series. */
  fetchPageviews: (range?: AnalyticsRange) => Promise<PageviewSummary | null>
  /** Fetch custom events. */
  fetchEvents: (
    range?: AnalyticsRange,
    name?: string,
    limit?: number,
  ) => Promise<AnalyticsEventRecord[]>
}

/**
 * Headless analytics dashboard composable. Uses the built-in NuxtFlare analytics API routes.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { summary, pageviews, loading, fetchSummary } = useAnalyticsDashboard()
 *   await fetchSummary('7d')
 *   </script>
 *   ```
 *
 * @param basePath - API prefix (default: '/api/analytics')
 */
export function useAnalytics(basePath = "/api/analytics"): UseAnalyticsReturn {
  const loading = ref(false)
  const error = ref<Error | null>(null)
  const summary = ref<AnalyticsSummary | null>(null)
  const pageviews = ref<PageviewSummary | null>(null)
  const events = ref<AnalyticsEventRecord[]>([])

  const fetchJson = async <T>(url: string, query?: Record<string, any>): Promise<T> => {
    const qs = query
      ? "?" +
        Object.entries(query)
          .filter(([, v]) => v !== undefined && v !== null && v !== "")
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
          .join("&")
      : ""
    const fullUrl = `${url}${qs}`
    if (typeof (globalThis as any).$fetch === "function") {
      return (globalThis as any).$fetch(fullUrl)
    }
    const res = await fetch(fullUrl)
    if (!res.ok) {
      throw new Error(`Analytics request failed: ${res.status} ${res.statusText}`)
    }
    return res.json()
  }

  /** Fetch the full KPI summary. */
  async function fetchSummary(range: AnalyticsRange = "7d") {
    loading.value = true
    error.value = null
    try {
      const data = await fetchJson<AnalyticsSummary>(`${basePath}/summary`, { range })
      summary.value = data ?? null
    } catch (e: any) {
      error.value = e
    } finally {
      loading.value = false
    }
    return summary.value
  }

  /** Fetch pageview time-series data. */
  async function fetchPageviews(range: AnalyticsRange = "7d") {
    loading.value = true
    error.value = null
    try {
      const data = await fetchJson<PageviewSummary>(`${basePath}/pageviews`, { range })
      pageviews.value = data ?? null
    } catch (e: any) {
      error.value = e
    } finally {
      loading.value = false
    }
    return pageviews.value
  }

  /** Fetch custom event breakdown. */
  async function fetchEvents(range: AnalyticsRange = "7d", name?: string, limit = 20) {
    loading.value = true
    error.value = null
    try {
      const data = await fetchJson<AnalyticsEventRecord[]>(`${basePath}/events`, {
        range,
        ...(name ? { name } : {}),
        limit,
      })
      events.value = data ?? []
    } catch (e: any) {
      error.value = e
    } finally {
      loading.value = false
    }
    return events.value
  }

  return {
    /** Whether a fetch is in flight. */
    loading: readonly(loading),
    /** Last error, if any. */
    error: readonly(error),
    /** KPI summary data. */
    summary: readonly(summary) as unknown as Readonly<Ref<AnalyticsSummary | null>>,
    /** Pageview time-series data. */
    pageviews: readonly(pageviews) as unknown as Readonly<Ref<PageviewSummary | null>>,
    /** Custom event records. */
    events: readonly(events) as unknown as Readonly<Ref<AnalyticsEventRecord[]>>,
    /** Fetch the KPI summary. */
    fetchSummary,
    /** Fetch pageview time-series. */
    fetchPageviews,
    /** Fetch custom events. */
    fetchEvents,
  }
}
