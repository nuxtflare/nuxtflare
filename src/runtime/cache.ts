export interface EdgeCacheInterface {
  /** The raw Cloudflare Cache instance (`caches.default`). */
  raw: any
  /** Matches a cached Response for a Request or URL string. */
  match: (request: Request | string) => Promise<Response | undefined>
  /** Puts a Response into the edge cache keyed by Request or URL string. */
  put: (request: Request | string, response: Response) => Promise<void>
  /** Deletes a cached entry by Request or URL string. */
  delete: (request: Request | string) => Promise<boolean>
}

/**
 * Access the native Cloudflare Workers Edge Cache (`caches.default`).
 *
 * Provides direct access to Cloudflare's Cache API for caching Response objects by Request at the
 * edge with typed match, put, and delete helpers. Returns `undefined` if running outside a
 * Cloudflare Workers environment.
 *
 * @see https://developers.cloudflare.com/workers/runtime-apis/cache/
 */
export function useEdgeCache(): EdgeCacheInterface | undefined {
  if (typeof caches !== "undefined" && (caches as any).default) {
    const raw = (caches as any).default
    return {
      raw,
      match: (req: Request | string) => raw.match(typeof req === "string" ? new Request(req) : req),
      put: (req: Request | string, res: Response) =>
        raw.put(typeof req === "string" ? new Request(req) : req, res),
      delete: (req: Request | string) =>
        raw.delete(typeof req === "string" ? new Request(req) : req),
    }
  }
  return undefined
}

/**
 * On-demand edge cache revalidation & purging (Void Cloud parity).
 *
 * Purges cached responses from Cloudflare's Edge Cache (`caches.default`) for the given path(s).
 *
 * @param pathOrUrl Single path/URL or array of paths to revalidate (e.g. `/api/posts`,
 *   `https://example.com/blog`)
 * @param event Optional event context for resolving host origin
 */
export async function revalidate(
  pathOrUrl: string | string[],
  event?: any,
): Promise<{ success: boolean; purged: string[] }> {
  const paths = Array.isArray(pathOrUrl) ? pathOrUrl : [pathOrUrl]
  const purged: string[] = []

  let origin = "https://localhost"
  if (event) {
    try {
      const req = (event as any).req || event
      const url = req?.url ? new URL(req.url, "https://localhost") : undefined
      if (url?.origin && url.origin !== "null") {
        origin = url.origin
      }
    } catch {
      // fallback to localhost
    }
  }

  const cache = useEdgeCache()

  for (const p of paths) {
    if (!p) continue
    const targetUrl =
      p.startsWith("http://") || p.startsWith("https://")
        ? p
        : `${origin}${p.startsWith("/") ? "" : "/"}${p}`

    if (cache) {
      try {
        await cache.delete(targetUrl)
        purged.push(p)
      } catch {
        // Failed delete in edge cache
      }
    } else {
      // In dev / test environment where caches.default is mocked or absent
      purged.push(p)
    }
  }

  return { success: true, purged }
}

/** Alias for revalidate matching Next.js / Void Cloud semantics. */
export const revalidatePath = revalidate

/**
 * Sets one or more semantic cache tags on an outgoing response. Cloudflare Edge Cache / CDN reads
 * the `Cache-Tag` header for tag-based cache purging.
 *
 * @param eventOrResponse Nuxt/Nitro RequestEvent, standard Response object, or response headers
 *   container
 * @param tags Single tag or array of tags (e.g. "products", ["blog", "post:123"])
 */
export function setCacheTags(eventOrResponse: any, tags: string | string[]): void {
  if (!eventOrResponse || !tags) return
  const tagList = (Array.isArray(tags) ? tags : [tags])
    .map((t) => (typeof t === "string" ? t.trim() : ""))
    .filter(Boolean)

  if (tagList.length === 0) return
  const tagHeaderValue = tagList.join(",")

  try {
    if (typeof eventOrResponse.node?.res?.setHeader === "function") {
      eventOrResponse.node.res.setHeader("Cache-Tag", tagHeaderValue)
    } else if (eventOrResponse.headers && typeof eventOrResponse.headers.set === "function") {
      eventOrResponse.headers.set("Cache-Tag", tagHeaderValue)
    } else if (
      eventOrResponse.response?.headers &&
      typeof eventOrResponse.response.headers.set === "function"
    ) {
      eventOrResponse.response.headers.set("Cache-Tag", tagHeaderValue)
    }
  } catch {}
}

/** Alias for `setCacheTags`. */
export const tagCache = setCacheTags

export interface RevalidateTagOptions {
  /** Cloudflare Zone ID (defaults to CLOUDFLARE_ZONE_ID or CF_ZONE_ID) */
  zoneId?: string
  /** Cloudflare API Token (defaults to CLOUDFLARE_API_TOKEN or CF_API_TOKEN) */
  apiToken?: string
  /** Whether to also purge internal KV/unstorage tag index (defaults to true) */
  purgeStorage?: boolean
}

export interface RevalidateTagResult {
  success: boolean
  tags: string[]
  purged: boolean
  error?: string
}

/**
 * On-demand edge cache tag purging (Void Cloud & Next.js parity).
 *
 * Purges cached entries associated with the specified tag(s) across Cloudflare's Edge CDN and
 * internal edge storage.
 *
 * @param tagOrTags Single tag or array of tags to purge
 * @param options Optional credentials and configuration overrides
 */
export async function revalidateTag(
  tagOrTags: string | string[],
  options?: RevalidateTagOptions,
): Promise<RevalidateTagResult> {
  const tags = (Array.isArray(tagOrTags) ? tagOrTags : [tagOrTags])
    .map((t) => (typeof t === "string" ? t.trim() : ""))
    .filter(Boolean)

  if (tags.length === 0) {
    return { success: true, tags: [], purged: false }
  }

  // 1. Purge internal storage tag index if enabled
  if (options?.purgeStorage !== false) {
    try {
      const { purgeCacheTag } = await import("./server/utils/cache")
      await purgeCacheTag(...tags)
    } catch {
      // Storage purge gracefully ignored if not in server context
    }
  }

  // 2. Purge Cloudflare Edge CDN cache tags via API
  const zoneId =
    options?.zoneId ||
    process.env.CLOUDFLARE_ZONE_ID ||
    process.env.CF_ZONE_ID ||
    process.env.FLARE_ZONE_ID
  const apiToken =
    options?.apiToken ||
    process.env.CLOUDFLARE_API_TOKEN ||
    process.env.CF_API_TOKEN ||
    process.env.CLOUDFLARE_TOKEN

  if (zoneId && apiToken) {
    try {
      const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ tags }),
      })

      const data = (await res.json()) as any
      if (data?.success) {
        return { success: true, tags, purged: true }
      }

      const errMsg =
        data?.errors?.[0]?.message || `Cloudflare purge failed with status ${res.status}`
      return { success: false, tags, purged: false, error: errMsg }
    } catch (err: any) {
      return {
        success: false,
        tags,
        purged: false,
        error: err?.message || "Failed to contact Cloudflare purge API",
      }
    }
  }

  // In local development, preview, or test environments without live credentials
  return { success: true, tags, purged: false }
}
