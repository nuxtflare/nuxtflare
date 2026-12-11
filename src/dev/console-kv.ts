import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { discoverKVs, type DiscoveredKV } from "../utils/kv-blob"
import { getConsoleDevEnv } from "./console-proxy"

interface DevKvNamespace {
  list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{
    keys: Array<{ name: string; expiration?: number; metadata?: unknown }>
    list_complete: boolean
    cursor?: string
  }>
  getWithMetadata(
    key: string,
    options?: { type?: "text" | "json" | "arrayBuffer" | "stream" },
  ): Promise<{ value: unknown; metadata: unknown }>
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number; metadata?: unknown },
  ): Promise<void>
  delete(key: string): Promise<void>
}

function getDiscoveredKvs(nuxt: Nuxt, options: FlareOptions): DiscoveredKV[] {
  const layers = (nuxt.options as unknown as { _layers?: unknown[] })._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  return discoverKVs(layers as any, options)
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

export async function handleConsoleKvRequest(
  event: any,
  nuxt: Nuxt,
  options: FlareOptions,
): Promise<Record<string, unknown>> {
  const rawUrl = event?.req?.url || event?.request?.url || event?.path || "/"
  const url = new URL(rawUrl, "http://localhost")
  const method = String(
    event?.req?.method || event?.request?.method || event?.method || "GET",
  ).toUpperCase()

  const namespaces = getDiscoveredKvs(nuxt, options)
  if (namespaces.length === 0) {
    return {
      namespaces: [],
      binding: null,
      keys: [],
      list_complete: true,
    }
  }

  const { env, error: envError } = await getConsoleDevEnv(nuxt, options)

  if (method === "GET") {
    const requestedBinding = url.searchParams.get("binding") || namespaces[0]!.binding
    const kv = env[requestedBinding] as DevKvNamespace | undefined

    if (!kv || typeof kv.list !== "function") {
      return {
        namespaces,
        binding: requestedBinding,
        keys: [],
        list_complete: true,
        error: envError || `KV binding "${requestedBinding}" is not active in dev proxy yet.`,
      }
    }

    const singleKey = url.searchParams.get("key")
    if (singleKey !== null && singleKey !== "") {
      const result = await kv.getWithMetadata(singleKey, { type: "text" })
      return {
        namespaces,
        binding: requestedBinding,
        key: singleKey,
        value: result.value,
        metadata: result.metadata ?? null,
      }
    }

    const prefix = url.searchParams.get("prefix") || undefined
    const cursor = url.searchParams.get("cursor") || undefined
    const listed = await kv.list({ prefix, cursor, limit: 100 })
    return {
      namespaces,
      binding: requestedBinding,
      keys: listed.keys,
      list_complete: listed.list_complete,
      cursor: listed.cursor,
    }
  }

  if (method === "POST" || method === "PUT") {
    const body = await readRequestJson(event)
    const bindingName = String(body.binding || namespaces[0]!.binding)
    const key = String(body.key || "").trim()
    if (!key) {
      return { ok: false, error: "Key is required." }
    }

    const kv = env[bindingName] as DevKvNamespace | undefined
    if (!kv || typeof kv.put !== "function") {
      return { ok: false, error: envError || `KV binding "${bindingName}" not found.` }
    }

    const rawValue = typeof body.value === "string" ? body.value : JSON.stringify(body.value ?? "")
    const ttlNum =
      body.ttl !== undefined && body.ttl !== "" && body.ttl !== null ? Number(body.ttl) : undefined
    const putOpts: { expirationTtl?: number; metadata?: unknown } = {}
    if (ttlNum && !Number.isNaN(ttlNum) && ttlNum >= 60) {
      putOpts.expirationTtl = ttlNum
    }
    if (body.metadata !== undefined && body.metadata !== null && body.metadata !== "") {
      putOpts.metadata = body.metadata
    }

    await kv.put(key, rawValue, putOpts)
    return { ok: true, binding: bindingName, key }
  }

  if (method === "DELETE") {
    const bindingName = url.searchParams.get("binding") || namespaces[0]!.binding
    const key = url.searchParams.get("key")
    const clearPrefix = url.searchParams.get("clearPrefix")
    const kv = env[bindingName] as DevKvNamespace | undefined
    if (!kv || typeof kv.delete !== "function") {
      return { ok: false, error: envError || `KV binding "${bindingName}" not found.` }
    }

    if (key) {
      await kv.delete(key)
      return { ok: true, deleted: 1, key }
    }

    if (clearPrefix !== null) {
      let deleted = 0
      let cursor: string | undefined
      do {
        const res = await kv.list({
          prefix: clearPrefix || undefined,
          cursor,
          limit: 100,
        })
        await Promise.all(res.keys.map((k) => kv.delete(k.name)))
        deleted += res.keys.length
        cursor = res.list_complete ? undefined : res.cursor
      } while (cursor)
      return { ok: true, deleted }
    }

    return { ok: false, error: "Missing key or clearPrefix parameter." }
  }

  return { ok: false, error: `Unsupported method: ${method}` }
}
