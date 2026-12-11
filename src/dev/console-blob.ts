import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { discoverBlobs, type DiscoveredBlob } from "../utils/kv-blob"
import { getConsoleDevEnv } from "./console-proxy"

interface DevR2Object {
  key: string
  size: number
  etag?: string
  uploaded?: Date | string
  httpMetadata?: { contentType?: string }
  customMetadata?: Record<string, string>
  body?: ReadableStream<Uint8Array> | null
}

interface DevR2Bucket {
  list(options?: {
    prefix?: string
    limit?: number
    cursor?: string
    include?: string[]
  }): Promise<{
    objects: DevR2Object[]
    truncated: boolean
    cursor?: string
  }>
  get(key: string): Promise<DevR2Object | null>
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<DevR2Object>
  delete(key: string | string[]): Promise<void>
}

function getDiscoveredBuckets(nuxt: Nuxt, options: FlareOptions): DiscoveredBlob[] {
  const layers = (nuxt.options as unknown as { _layers?: unknown[] })._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  return discoverBlobs(layers as any, options)
}

export async function handleConsoleBlobRequest(
  event: any,
  nuxt: Nuxt,
  options: FlareOptions,
): Promise<Record<string, unknown> | Response> {
  const rawUrl = event?.req?.url || event?.request?.url || event?.path || "/"
  const url = new URL(rawUrl, "http://localhost")
  const method = String(
    event?.req?.method || event?.request?.method || event?.method || "GET",
  ).toUpperCase()

  const buckets = getDiscoveredBuckets(nuxt, options)
  if (buckets.length === 0) {
    return {
      buckets: [],
      binding: null,
      objects: [],
      truncated: false,
    }
  }

  const { env, error: envError } = await getConsoleDevEnv(nuxt, options)

  if (method === "GET") {
    const requestedBinding = url.searchParams.get("binding") || buckets[0]!.binding
    const r2 = env[requestedBinding] as DevR2Bucket | undefined

    if (!r2 || typeof r2.list !== "function") {
      return {
        buckets,
        binding: requestedBinding,
        objects: [],
        truncated: false,
        error: envError || `R2 binding "${requestedBinding}" is not active in dev proxy yet.`,
      }
    }

    const fileKey = url.searchParams.get("key")
    if (fileKey) {
      const obj = await r2.get(fileKey)
      if (!obj || !obj.body) {
        return new Response("Not Found", { status: 404 })
      }
      const isDownload = url.searchParams.get("download") === "1"
      const filename = fileKey.split("/").pop() || "file"
      const headers = new Headers({
        "Content-Type": obj.httpMetadata?.contentType || "application/octet-stream",
        "Cache-Control": "no-store",
      })
      if (isDownload) {
        headers.set("Content-Disposition", `attachment; filename="${filename}"`)
      }
      return new Response(obj.body, { status: 200, headers })
    }

    const prefix = url.searchParams.get("prefix") || undefined
    const cursor = url.searchParams.get("cursor") || undefined
    const listed = await r2.list({
      prefix,
      cursor,
      limit: 100,
      include: ["httpMetadata", "customMetadata"],
    })

    return {
      buckets,
      binding: requestedBinding,
      objects: listed.objects.map((o) => ({
        key: o.key,
        size: o.size,
        etag: o.etag,
        uploaded:
          o.uploaded instanceof Date
            ? o.uploaded.toISOString()
            : typeof o.uploaded === "string"
              ? o.uploaded
              : undefined,
        contentType: o.httpMetadata?.contentType || "application/octet-stream",
      })),
      truncated: listed.truncated,
      cursor: listed.cursor,
    }
  }

  if (method === "POST") {
    const req = event?.req || event?.request
    if (!req || typeof req.formData !== "function") {
      return { ok: false, error: "Multipart formData is not supported in this request." }
    }
    const formData = await req.formData()
    const bindingName = String(formData.get("binding") || buckets[0]!.binding)
    const prefix = String(formData.get("prefix") || "").replace(/^\/+|\/+$/g, "")
    const file = formData.get("file")

    if (!file || typeof file !== "object" || typeof (file as File).arrayBuffer !== "function") {
      return { ok: false, error: "No file provided." }
    }

    const r2 = env[bindingName] as DevR2Bucket | undefined
    if (!r2 || typeof r2.put !== "function") {
      return { ok: false, error: envError || `R2 binding "${bindingName}" not found.` }
    }

    const f = file as File
    const targetKey = prefix ? `${prefix}/${f.name}` : f.name
    await r2.put(targetKey, await f.arrayBuffer(), {
      httpMetadata: { contentType: f.type || "application/octet-stream" },
    })

    return { ok: true, binding: bindingName, key: targetKey, size: f.size }
  }

  if (method === "DELETE") {
    const bindingName = url.searchParams.get("binding") || buckets[0]!.binding
    const key = url.searchParams.get("key")
    const r2 = env[bindingName] as DevR2Bucket | undefined
    if (!r2 || typeof r2.delete !== "function") {
      return { ok: false, error: envError || `R2 binding "${bindingName}" not found.` }
    }
    if (!key) {
      return { ok: false, error: "Missing key parameter." }
    }
    await r2.delete(key)
    return { ok: true, key }
  }

  return { ok: false, error: `Unsupported method: ${method}` }
}
