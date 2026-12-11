import {
  createError,
  getRequestURL,
  getRequestHeader,
  getQuery,
  type RequestEvent,
} from "nuxt/server"

import type { StorageOptions, StorageImagePreset, BlobAccessTier } from "../../../types"
import { getR2Binding, parseByteSize, createBlob } from "../../blob"
import { createImages } from "../../images"
import { getDevMockBlobStore } from "./blob-store"
import { getNuxtFlareConfig, getSessionSecret } from "./config"
import { getAuthContext } from "./context"

/** Returns the resolved storage configuration from runtimeConfig. */
export function getStorageConfig(event?: RequestEvent): StorageOptions {
  const cfg = getNuxtFlareConfig(event)
  return {
    prefix: "/api/storage",
    maxSize: "20MB",
    allowedTypes: ["*"],
    scope: "public",
    defaultAccess: "public",
    ...cfg.storage,
    ...cfg.blob,
  }
}

/** Parses duration strings like '15m', '1h', '7d' or raw seconds into integer seconds. */
export function parseDurationSeconds(duration: string | number): number {
  if (typeof duration === "number") return duration
  const match = duration.trim().match(/^(\d+(?:\.\d+)?)\s*(s|m|h|d|w)?$/i)
  if (!match) return Number(duration) || 3600
  const num = parseFloat(match[1])
  const unit = (match[2] || "s").toLowerCase()
  const multipliers: Record<string, number> = {
    s: 1,
    m: 60,
    h: 3600,
    d: 86400,
    w: 604800,
  }
  return Math.round(num * (multipliers[unit] || 1))
}

/**
 * Resolves the directory scope prefix based on the storage configuration and active auth context.
 *
 * - 'org': `org_${organizationId}`
 * - 'user': `user_${userId}`
 * - 'public': `public`
 */
export async function resolveStorageScopePrefix(
  event: RequestEvent,
  config: StorageOptions,
): Promise<string> {
  const scope = config.scope || "public"

  if (scope === "org") {
    const authCtx = await getAuthContext(event)
    const orgId = authCtx?.organization?.id || authCtx?.session?.currentOrganizationId
    if (!orgId) {
      throw createError({
        statusCode: 403,
        statusMessage: "Forbidden",
        message: "Active organization required for organization-scoped storage",
      })
    }
    return `org_${orgId}`
  }

  if (scope === "user") {
    const authCtx = await getAuthContext(event)
    const userId = authCtx?.user?.id
    if (!userId) {
      throw createError({
        statusCode: 401,
        statusMessage: "Unauthorized",
        message: "Authentication required for user-scoped storage",
      })
    }
    return `user_${userId}`
  }

  return "public"
}

/** Sanitizes a filename to prevent path traversal and malformed URL characters. */
export function sanitizeFilename(filename: string): string {
  const clean = filename
    .toLowerCase()
    .replace(/[^\w.-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")

  if (!clean || /^[.-]+$/.test(clean)) {
    return "unnamed-file"
  }
  return clean
}

/** Validates a file against configured maxSize and allowed MIME types. */
export function validateStorageFile(
  file: { data: Uint8Array | ArrayBuffer; type?: string; size?: number },
  config: StorageOptions,
): void {
  const maxBytes = parseByteSize(config.maxSize || "20MB")
  const fileSize = file.size ?? file.data.byteLength

  if (maxBytes > 0 && fileSize > maxBytes) {
    throw createError({
      statusCode: 413,
      statusMessage: "Payload Too Large",
      message: `File size (${fileSize} bytes) exceeds maximum allowed size of ${config.maxSize}`,
    })
  }

  const allowedTypes = config.allowedTypes || ["*"]
  if (!allowedTypes.includes("*")) {
    const fileType = (file.type || "application/octet-stream").toLowerCase()
    const isAllowed = allowedTypes.some((pattern) => {
      const lowerPattern = pattern.toLowerCase()
      if (lowerPattern.endsWith("/*")) {
        const prefix = lowerPattern.slice(0, -1) // e.g. "image/"
        return fileType.startsWith(prefix)
      }
      return fileType === lowerPattern
    })

    if (!isAllowed) {
      throw createError({
        statusCode: 415,
        statusMessage: "Unsupported Media Type",
        message: `File type "${fileType}" is not allowed. Permitted types: ${allowedTypes.join(", ")}`,
      })
    }
  }
}

/**
 * Uploads a file to Cloudflare R2 storage with tenant scoping, validation, and access tier tagging.
 *
 * @example
 *   ;```ts
 *   const file = await uploadStorageFile(event, {
 *     data: buffer,
 *     filename: "avatar.png",
 *     type: "image/png",
 *   })
 *   ```
 */
export async function uploadStorageFile(
  event: RequestEvent,
  file: { data: Uint8Array | ArrayBuffer; filename?: string; type?: string; size?: number },
  options: { key?: string; access?: BlobAccessTier; customMetadata?: Record<string, string> } = {},
): Promise<{
  key: string
  pathname: string
  url: string
  size: number
  type: string
  etag: string
  access: BlobAccessTier
  customMetadata?: Record<string, string>
}> {
  const config = getStorageConfig(event)
  validateStorageFile(file, config)

  let key = options.key
  if (!key) {
    const scopePrefix = await resolveStorageScopePrefix(event, config)
    const rawName = file.filename || `file-${Date.now()}`
    const cleanName = sanitizeFilename(rawName)
    const uniqueId = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
    key = `${scopePrefix}/${uniqueId}-${cleanName}`
  }

  // Ensure key doesn't start with leading slash
  key = key.replace(/^\/+/, "")

  const contentType = file.type || "application/octet-stream"
  const access = options.access || config.defaultAccess || "public"
  const metadata = {
    ...options.customMetadata,
    access,
  }

  try {
    const r2 = getR2Binding("BLOB", event)
    const r2Object = await r2.put(key, file.data, {
      httpMetadata: {
        contentType,
      },
      customMetadata: metadata,
    })

    const url = buildStorageUrl(event, key)

    return {
      key,
      pathname: key,
      url,
      size: r2Object.size,
      type: contentType,
      etag: r2Object.etag,
      access,
      customMetadata: metadata,
    }
  } catch (err: any) {
    console.error("[flare:storage] R2 upload failed:", err?.message || err)
    const procEnv = (globalThis as any).process?.env || {}
    const isDev = Boolean(import.meta.dev || procEnv.NODE_ENV !== "production")
    if (!isDev) {
      throw createError({
        statusCode: 500,
        statusMessage: "Internal Server Error",
        message: `Failed to upload file to R2: ${err?.message || "Storage error"}`,
      })
    }

    // In dev mode when R2 binding is not available, store in dev mock store
    const store = getDevMockBlobStore()
    const rawData = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data)
    const size = file.size ?? rawData.byteLength
    const uploaded = new Date().toISOString()
    const etag = `mock-${Date.now()}`

    store.set(key, {
      key,
      size,
      contentType,
      uploaded,
      data: rawData,
      access,
    })

    const url = buildStorageUrl(event, key)
    return {
      key,
      pathname: key,
      url,
      size,
      type: contentType,
      etag,
      access,
      customMetadata: metadata,
    }
  }
}

/**
 * Builds the public CDN or download URL for a storage key, with Cloudflare Image Resizing
 * transforms (/cdn-cgi/image/...) or query fallback.
 */
export function buildStorageUrl(
  event: RequestEvent,
  key: string,
  transform?: StorageImagePreset & { preset?: string },
): string {
  const config = getStorageConfig(event)
  const cleanKey = key.replace(/^\/+/, "")

  let baseUrl = ""
  if (config.cdnUrl) {
    baseUrl = `${config.cdnUrl.replace(/\/$/, "")}/${cleanKey}`
  } else if (event) {
    try {
      const reqUrl = getRequestURL(event)
      const prefix = config.prefix || "/api/storage"
      baseUrl = `${reqUrl.protocol}//${reqUrl.host}${prefix}/file/${cleanKey}`
    } catch {
      const prefix = config.prefix || "/api/storage"
      baseUrl = `${prefix}/file/${cleanKey}`
    }
  } else {
    const prefix = config.prefix || "/api/storage"
    baseUrl = `${prefix}/file/${cleanKey}`
  }

  if (!transform) {
    return baseUrl
  }

  // Apply named preset if present
  let appliedTransform: StorageImagePreset = { ...transform }
  if (transform.preset && config.images?.presets?.[transform.preset]) {
    appliedTransform = {
      ...config.images.presets[transform.preset],
      ...transform,
    }
  }

  const cfOpts: string[] = []
  if (appliedTransform.width) cfOpts.push(`width=${appliedTransform.width}`)
  if (appliedTransform.height) cfOpts.push(`height=${appliedTransform.height}`)
  if (appliedTransform.quality) cfOpts.push(`quality=${appliedTransform.quality}`)
  if (appliedTransform.format) cfOpts.push(`format=${appliedTransform.format}`)
  if (appliedTransform.fit) cfOpts.push(`fit=${appliedTransform.fit}`)

  if (cfOpts.length === 0) return baseUrl

  const useCfResizing = config.images?.resizing !== false
  if (useCfResizing) {
    const cfParamStr = cfOpts.join(",")
    try {
      const parsed = new URL(baseUrl)
      return `${parsed.origin}/cdn-cgi/image/${cfParamStr}${parsed.pathname}${parsed.search}`
    } catch {
      const cleanPath = baseUrl.startsWith("/") ? baseUrl : `/${baseUrl}`
      return `/cdn-cgi/image/${cfParamStr}${cleanPath}`
    }
  }

  // Fallback to query params if Cloudflare Image Resizing explicitly disabled
  const params = new URLSearchParams()
  if (appliedTransform.width) params.set("w", String(appliedTransform.width))
  if (appliedTransform.height) params.set("h", String(appliedTransform.height))
  if (appliedTransform.quality) params.set("q", String(appliedTransform.quality))
  if (appliedTransform.format) params.set("f", appliedTransform.format)
  if (appliedTransform.fit) params.set("fit", appliedTransform.fit)

  const queryString = params.toString()
  return queryString ? `${baseUrl}?${queryString}` : baseUrl
}

/** Creates a signed upload ticket for direct client uploads without hitting server size bottlenecks. */
export async function createPresignedUploadTicket(
  event: RequestEvent,
  input: {
    filename: string
    type: string
    size?: number
    expiresIn?: number | string
    access?: BlobAccessTier
  },
): Promise<{
  key: string
  uploadUrl: string
  ticket: string
  expiresAt: number
  access: BlobAccessTier
}> {
  const config = getStorageConfig(event)
  const scopePrefix = await resolveStorageScopePrefix(event, config)
  const cleanName = sanitizeFilename(input.filename || "file")
  const key = `${scopePrefix}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${cleanName}`
  const access = input.access || config.defaultAccess || "public"

  const durationSec = parseDurationSeconds(input.expiresIn || 900) // 15 minutes default
  const expiresAt = Date.now() + durationSec * 1000

  // HMAC secret from session secret or internal key
  const secretKey = getSessionSecret(event)
  const encoder = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )

  const payload = `${key}:${input.type}:${expiresAt}:${access}`
  const signatureBuffer = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(payload))
  const signatureHex = Array.from(new Uint8Array(signatureBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")

  const ticket = `${expiresAt}.${signatureHex}`
  const prefix = config.prefix || "/api/storage"
  const uploadUrl = `${prefix}/upload?key=${encodeURIComponent(key)}&type=${encodeURIComponent(input.type)}&access=${access}&ticket=${ticket}`

  return {
    key,
    uploadUrl,
    ticket,
    expiresAt,
    access,
  }
}

/** Generates a true R2 presigned URL for direct client-to-R2 upload (bypassing the server proxy). */
export async function createPresignedUploadUrl(
  event: RequestEvent,
  input: {
    pathname: string
    contentType?: string
    expiresIn?: number | string
  },
): Promise<{ url: string; key: string; expiresAt: number }> {
  const blobClient = createBlob(undefined, event)
  return await blobClient.createUploadUrl(input.pathname, {
    contentType: input.contentType,
    expiresIn: input.expiresIn,
  })
}

/** Verifies a presigned upload ticket. Throws 403 if invalid or expired. */
export async function verifyPresignedUploadTicket(
  event: RequestEvent,
  key: string,
  type: string,
  ticket: string,
  access: BlobAccessTier = "public",
): Promise<boolean> {
  const [expiresAtStr, signatureHex] = ticket.split(".")
  const expiresAt = Number(expiresAtStr)

  if (!expiresAt || !signatureHex || Date.now() > expiresAt) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Presigned upload ticket has expired or is invalid",
    })
  }

  const secretKey = getSessionSecret(event)
  const encoder = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  )

  const payloadWithAccess = `${key}:${type}:${expiresAt}:${access}`
  const sigBytes = new Uint8Array(
    signatureHex.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) || [],
  )

  const isValid = await crypto.subtle.verify(
    "HMAC",
    cryptoKey,
    sigBytes as unknown as BufferSource,
    encoder.encode(payloadWithAccess),
  )

  if (!isValid) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Invalid ticket signature",
    })
  }

  return true
}

/** Generates an HMAC signed token and URL for accessing unlisted/private files or forced downloads. */
export async function createSignedBlobToken(
  event: RequestEvent,
  key: string,
  options?: { expiresIn?: number | string; download?: boolean },
): Promise<{ token: string; expiresAt: number; url: string }> {
  const cleanKey = key.replace(/^\/+/, "")
  const durationSec = parseDurationSeconds(options?.expiresIn || 3600)
  const expiresAt = Date.now() + durationSec * 1000
  const isDownload = options?.download ? 1 : 0

  const secretKey = getSessionSecret(event)
  const encoder = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )

  const payload = `${cleanKey}:${expiresAt}:${isDownload}`
  const signatureBuffer = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(payload))
  const signatureHex = Array.from(new Uint8Array(signatureBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")

  const token = `${expiresAt}.${isDownload}.${signatureHex}`
  const config = getStorageConfig(event)
  const prefix = config.prefix || "/api/storage"
  const downloadParam = isDownload ? "&download=1" : ""
  const url = `${prefix}/file/${cleanKey}?token=${token}${downloadParam}`

  return { token, expiresAt, url }
}

/** Verifies an HMAC signed file token. Throws 403 if expired or invalid. */
export async function verifySignedBlobToken(
  event: RequestEvent,
  key: string,
  token: string,
): Promise<{ valid: boolean; download: boolean }> {
  const cleanKey = key.replace(/^\/+/, "")
  const parts = token.split(".")
  if (parts.length !== 3) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Malformed signed file token",
    })
  }

  const [expiresAtStr, downloadStr, signatureHex] = parts
  const expiresAt = Number(expiresAtStr)
  const isDownload = downloadStr === "1"

  if (!expiresAt || !signatureHex || Date.now() > expiresAt) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Signed file URL has expired",
    })
  }

  const secretKey = getSessionSecret(event)
  const encoder = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  )

  const payload = `${cleanKey}:${expiresAt}:${isDownload ? 1 : 0}`
  const sigBytes = new Uint8Array(
    signatureHex.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) || [],
  )

  const isValid = await crypto.subtle.verify(
    "HMAC",
    cryptoKey,
    sigBytes as unknown as BufferSource,
    encoder.encode(payload),
  )

  if (!isValid) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Invalid signed file token signature",
    })
  }

  return { valid: true, download: isDownload }
}

/**
 * Returns a signed download URL for an R2 object with optional custom filename and expiration.
 *
 * @example
 *   ;```ts
 *   const url = await getDownloadUrl(event, "reports/annual.pdf", { expiresIn: "1h" })
 *   ```
 */
export async function getDownloadUrl(
  event: RequestEvent,
  key: string,
  options?: { expiresIn?: number | string; download?: boolean; filename?: string },
): Promise<string> {
  const res = await createSignedBlobToken(event, key, {
    expiresIn: options?.expiresIn,
    download: options?.download ?? true,
  })
  if (options?.filename) {
    return `${res.url}&filename=${encodeURIComponent(options.filename)}`
  }
  return res.url
}

/**
 * Deletes a file from R2 storage.
 *
 * @example
 *   ;```ts
 *   await deleteStorageFile(event, "uploads/avatar.png")
 *   ```
 */
export async function deleteStorageFile(
  event: RequestEvent,
  key: string,
): Promise<{ success: boolean }> {
  const cleanKey = key.replace(/^\/+/, "")
  try {
    const r2 = getR2Binding("BLOB", event)
    await r2.delete(cleanKey)
  } catch (err: any) {
    console.error("[flare:storage] R2 delete failed:", err?.message || err)
    const procEnv = (globalThis as any).process?.env || {}
    const isDev = Boolean(import.meta.dev || procEnv.NODE_ENV !== "production")
    if (!isDev) {
      throw createError({
        statusCode: 500,
        statusMessage: "Internal Server Error",
        message: `Failed to delete file from R2: ${err?.message || "Storage error"}`,
      })
    }

    // In dev mode when R2 binding is not available, remove from dev mock store
    const store = getDevMockBlobStore()
    store.delete(cleanKey)
  }
  return { success: true }
}

/**
 * Lists objects from R2 storage with pagination and access tier metadata.
 *
 * @example
 *   ;```ts
 *   const { files, cursor } = await listStorageFiles(event, { limit: 20 })
 *   ```
 */
export async function listStorageFiles(
  event: RequestEvent,
  options?: { prefix?: string; limit?: number; cursor?: string; access?: BlobAccessTier },
): Promise<{
  files: Array<{
    key: string
    size: number
    uploaded: string
    url: string
    pathname: string
    access: BlobAccessTier
  }>
  cursor?: string
  truncated: boolean
}> {
  const config = getStorageConfig(event)
  try {
    const r2 = getR2Binding("BLOB", event)
    const result = await r2.list({
      prefix: options?.prefix,
      limit: options?.limit || 60,
      cursor: options?.cursor,
    })

    const prefix = config.prefix || "/api/storage"
    let files = (result.objects || []).map((obj) => {
      const url = `${prefix}/file/${obj.key}`
      const access = (obj.customMetadata?.access as BlobAccessTier) || "public"
      return {
        key: obj.key,
        size: obj.size,
        uploaded: obj.uploaded ? new Date(obj.uploaded).toISOString() : new Date().toISOString(),
        url,
        pathname: obj.key,
        access,
      }
    })

    if (options?.access) {
      files = files.filter((f) => f.access === options.access)
    }

    return {
      files,
      cursor: result.truncated ? result.cursor : undefined,
      truncated: Boolean(result.truncated),
    }
  } catch (err: any) {
    console.error("[flare:storage] R2 list failed:", err?.message || err)
    const procEnv = (globalThis as any).process?.env || {}
    const isDev = Boolean(import.meta.dev || procEnv.NODE_ENV !== "production")
    if (!isDev) {
      throw createError({
        statusCode: 500,
        statusMessage: "Internal Server Error",
        message: `Failed to list files from R2: ${err?.message || "Storage error"}`,
      })
    }

    // In dev mode fallback
    const store = getDevMockBlobStore()
    const prefix = config.prefix || "/api/storage"
    let files = Array.from(store.values())
      .filter((f) => !options?.prefix || f.key.startsWith(options.prefix))
      .map((item) => ({
        key: item.key,
        size: item.size,
        uploaded: item.uploaded,
        url: `${prefix}/file/${item.key}`,
        pathname: item.key,
        access: (item.access as BlobAccessTier) || "public",
      }))

    if (options?.access) {
      files = files.filter((f) => f.access === options.access)
    }

    const limit = options?.limit || 60
    return {
      files: files.slice(0, limit),
      truncated: false,
    }
  }
}

/**
 * Serves an object from R2 with streaming, range requests (206 Partial Content), access tier
 * enforcement, ETag caching, and download headers.
 *
 * @example
 *   ;```ts
 *   return await serveStorageFile(event, "uploads/avatar.png")
 *   ```
 */
export async function serveStorageFile(event: RequestEvent, key: string): Promise<Response | null> {
  const cleanKey = key.replace(/^\/+/, "")

  // Prevent path traversal
  if (cleanKey.includes("..") || cleanKey.includes("\\") || cleanKey.includes("\0")) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Invalid storage key",
    })
  }

  const query = getQuery(event)

  // Cloudflare Image Resizing: when transform query params are present and assets are served
  // behind a Cloudflare-proxied cdnUrl, redirect to the /cdn-cgi/image/ edge path so Cloudflare
  // performs the resize at the edge. Transforms require a configured cdnUrl; in dev (no cdnUrl)
  // the raw file is served without transformation. Skip the redirect for signed-token access so
  // private / unlisted files are never exposed through a public CDN URL.
  const hasTransform = ["w", "h", "f", "fit", "q"].some(
    (p) => query[p] !== undefined && query[p] !== "",
  )
  if (hasTransform) {
    const storageConfig = getStorageConfig(event)
    if (storageConfig.cdnUrl && !query.token) {
      const transform: StorageImagePreset = {}
      if (query.w) transform.width = Number(query.w)
      if (query.h) transform.height = Number(query.h)
      if (query.q) transform.quality = Number(query.q)
      if (query.f) transform.format = String(query.f) as StorageImagePreset["format"]
      if (query.fit) transform.fit = String(query.fit) as StorageImagePreset["fit"]
      const redirectUrl = buildStorageUrl(event, cleanKey, transform)
      return new Response(null, {
        status: 302,
        headers: { Location: redirectUrl },
      })
    }
  }

  let object: any = null

  // Parse Range header for HTML5 video/audio seeking and resumed downloads
  const rangeHeader = getRequestHeader(event, "range")
  let r2Range: any = undefined
  let isRange = false

  if (rangeHeader && rangeHeader.startsWith("bytes=")) {
    const rangeVal = rangeHeader.slice(6).trim()
    const [startStr, endStr] = rangeVal.split("-")
    const start = startStr ? parseInt(startStr, 10) : undefined
    const end = endStr ? parseInt(endStr, 10) : undefined

    if (start !== undefined && end !== undefined && !isNaN(start) && !isNaN(end) && end >= start) {
      r2Range = { offset: start, length: end - start + 1 }
      isRange = true
    } else if (start !== undefined && !isNaN(start)) {
      r2Range = { offset: start }
      isRange = true
    } else if (end !== undefined && !isNaN(end)) {
      r2Range = { suffix: end }
      isRange = true
    }
  }

  try {
    const cfg = getNuxtFlareConfig(event)
    const bindingName = cfg.blob?.binding || "BLOB"
    const r2 = getR2Binding(bindingName, event)
    object = await r2
      .get(cleanKey, r2Range ? ({ range: r2Range } as any) : undefined)
      .catch(() => null)
  } catch (err: any) {
    console.error("[flare:storage] R2 retrieve failed:", err?.message || err)
    const procEnv = (globalThis as any).process?.env || {}
    const isDev = Boolean(import.meta.dev || procEnv.NODE_ENV !== "production")
    if (!isDev) {
      throw createError({
        statusCode: 500,
        statusMessage: "Internal Server Error",
        message: `Failed to retrieve file from R2: ${err?.message || "Storage error"}`,
      })
    }
    // In dev mode when running without Wrangler / Miniflare R2 binding attached
    object = null
  }

  if (!object) {
    const procEnv = (globalThis as any).process?.env || {}
    const isDev = Boolean(import.meta.dev || procEnv.NODE_ENV !== "production")

    if (isDev) {
      // Check dev mock store first
      const store = getDevMockBlobStore()
      const devItem = store.get(cleanKey)
      if (devItem && devItem.data) {
        const query = getQuery(event)
        const forceDownload = query.download === "1" || query.download === "true"
        const rawFilename = (query.filename as string) || cleanKey.split("/").pop() || "download"
        const headers: Record<string, string> = {
          "Content-Type": devItem.contentType || "application/octet-stream",
          "Content-Length": String(devItem.data.byteLength),
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-cache",
        }
        if (forceDownload) {
          headers["Content-Disposition"] = `attachment; filename="${sanitizeFilename(rawFilename)}"`
        }
        return new Response(devItem.data as unknown as BodyInit, { headers })
      }

      if (
        cleanKey.endsWith(".png") ||
        cleanKey.endsWith(".webp") ||
        cleanKey.endsWith(".jpg") ||
        cleanKey.endsWith(".jpeg") ||
        cleanKey.endsWith(".svg")
      ) {
        const filename = cleanKey.split("/").pop() || cleanKey
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400" fill="none">
          <rect width="600" height="400" fill="#0f172a"/>
          <rect x="20" y="20" width="560" height="360" rx="12" fill="#1e293b" stroke="#334155" stroke-dasharray="8 8" stroke-width="2"/>
          <circle cx="300" cy="180" r="48" fill="#0284c7" fill-opacity="0.2" stroke="#0284c7" stroke-width="3"/>
          <path d="M284 196L296 172L308 188L316 178L328 196H284Z" fill="#38bdf8"/>
          <circle cx="316" cy="164" r="6" fill="#38bdf8"/>
          <text x="300" y="260" font-family="-apple-system, system-ui, sans-serif" font-size="16" font-weight="600" fill="#f8fafc" text-anchor="middle">${filename}</text>
          <text x="300" y="285" font-family="-apple-system, system-ui, sans-serif" font-size="12" fill="#94a3b8" text-anchor="middle">Cloudflare R2 Dev Preview</text>
        </svg>`
        return new Response(svg, {
          headers: {
            "Content-Type": "image/svg+xml",
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-cache",
          },
        })
      }
    }

    throw createError({
      statusCode: 404,
      statusMessage: "Not Found",
      message: `Storage file "${cleanKey}" not found`,
    })
  }

  const token = query.token as string | undefined
  const access = (object.customMetadata?.access as BlobAccessTier) || "public"

  let tokenVerified: { valid: boolean; download: boolean } | null = null
  if (token) {
    tokenVerified = await verifySignedBlobToken(event, cleanKey, token)
  }

  // 1. Private access tier: requires authenticated session
  if (access === "private") {
    // If a valid signed token was provided, allow access
    if (!tokenVerified?.valid) {
      const authCtx = await getAuthContext(event)
      if (!authCtx?.user) {
        throw createError({
          statusCode: 401,
          statusMessage: "Unauthorized",
          message: `Authentication required to access private file "${cleanKey}"`,
        })
      }

      // Check tenant scoping if present
      if (cleanKey.startsWith("user_")) {
        const requiredUserId = cleanKey.split("/")[0].slice(5)
        if (authCtx.user.id !== requiredUserId) {
          throw createError({
            statusCode: 403,
            statusMessage: "Forbidden",
            message: "You do not have permission to access this private file",
          })
        }
      } else if (cleanKey.startsWith("org_")) {
        const requiredOrgId = cleanKey.split("/")[0].slice(4)
        const userOrgId = authCtx.organization?.id || authCtx.session?.currentOrganizationId
        if (userOrgId !== requiredOrgId) {
          throw createError({
            statusCode: 403,
            statusMessage: "Forbidden",
            message: "You do not have permission to access this organization file",
          })
        }
      }
    }
  }

  // 2. Unlisted access tier: requires valid signed token
  if (access === "unlisted") {
    if (!tokenVerified?.valid) {
      throw createError({
        statusCode: 403,
        statusMessage: "Forbidden",
        message: `Signed token is required to access unlisted file "${cleanKey}"`,
      })
    }
  }

  // Handle HTTP conditional caching (ETag)
  const ifNoneMatch = getRequestHeader(event, "if-none-match")
  if (ifNoneMatch && (ifNoneMatch === object.etag || ifNoneMatch === `W/"${object.etag}"`)) {
    const ev = event as any
    if (ev.node?.res) {
      ev.node.res.statusCode = 304
    } else {
      ev.status = 304
    }
    return null
  }

  const headers: Record<string, string> = {
    ETag: object.etag,
    "Content-Type": object.httpMetadata?.contentType || "application/octet-stream",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control":
      access === "public"
        ? object.httpMetadata?.cacheControl || "public, max-age=31536000, immutable"
        : "private, no-cache, no-store, must-revalidate",
  }

  // 416 Range Not Satisfiable: a range was requested but R2 could not honor it (e.g. the
  // requested offset is beyond the object size). Per RFC 7233 we signal the object's full size.
  if (isRange && !object.range) {
    return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": `bytes */${object.size}`,
        "Accept-Ranges": "bytes",
      },
    })
  }

  // Handle Range 206 Partial Content
  if (isRange && object.range) {
    const offset = object.range.offset ?? 0
    const length = object.range.length ?? object.size
    const end = offset + length - 1
    headers["Content-Range"] = `bytes ${offset}-${end}/${object.size}`
    headers["Content-Length"] = String(length)
    if ((event as any).node?.res) (event as any).node.res.statusCode = 206
    return new Response(object.body as unknown as BodyInit, { status: 206, headers })
  }

  headers["Content-Length"] = String(object.size)

  // Handle download attachment
  const forceDownload =
    query.download === "1" || query.download === "true" || Boolean(tokenVerified?.download)

  if (forceDownload) {
    const rawFilename = (query.filename as string) || cleanKey.split("/").pop() || "download"
    const safeFilename = sanitizeFilename(rawFilename)
    headers["Content-Disposition"] = `attachment; filename="${safeFilename}"`
  } else if (object.httpMetadata?.contentDisposition) {
    headers["Content-Disposition"] = object.httpMetadata.contentDisposition
  } else {
    const ct = (object.httpMetadata?.contentType || "").toLowerCase()
    // Security: prevent HTML/SVG stored XSS execution in direct browser navigations
    if (ct.includes("text/html") || ct.includes("image/svg+xml")) {
      headers["Content-Disposition"] = "attachment"
    }
  }

  if (!forceDownload && hasTransform) {
    const ct = (object.httpMetadata?.contentType || "").toLowerCase()
    if (ct.startsWith("image/") && !ct.includes("image/svg+xml") && object.body) {
      try {
        const transformed = await createImages(undefined, event as any).transform(
          object.body as ReadableStream<Uint8Array>,
          {
            ...(query.w ? { width: Number(query.w) } : {}),
            ...(query.h ? { height: Number(query.h) } : {}),
            ...(query.q ? { quality: Number(query.q) } : {}),
            ...(query.f ? { format: String(query.f) as StorageImagePreset["format"] } : {}),
            ...(query.fit ? { fit: String(query.fit) as StorageImagePreset["fit"] } : {}),
          },
        )
        const outHeaders = new Headers(transformed.headers)
        outHeaders.set("Cache-Control", headers["Cache-Control"]!)
        outHeaders.set("X-Content-Type-Options", "nosniff")
        return new Response(transformed.body, {
          status: transformed.status,
          headers: outHeaders,
        })
      } catch {
        // IMAGES binding not configured or unsupported in local dev — fall back to raw R2 object
      }
    }
  }

  return new Response(object.body as unknown as BodyInit, { headers })
}

export interface HandleUploadOptions {
  /** Form key in multipart form-data (e.g. 'file' or 'files') */
  formKey?: string
  /** Whether multiple files should be returned as array (defaults to true if multiple files present) */
  multiple?: boolean
  /** NuxtHub-compatible ensure options */
  ensure?: {
    maxSize?: string | number
    types?: string[]
  }
  /** NuxtHub-compatible put options */
  put?: {
    prefix?: string
    addRandomSuffix?: boolean
    customMetadata?: Record<string, string>
    access?: BlobAccessTier
  }
  /** Target key in R2 bucket (or key generator function) */
  key?: string | ((file: { filename: string; type: string; size: number }) => string)
  /** Target directory or prefix in R2 (e.g. 'avatars', 'documents') */
  dir?: string
  /** Access tier: 'public' | 'unlisted' | 'private' */
  access?: BlobAccessTier
  /** Custom metadata to attach to the R2 object */
  customMetadata?: Record<string, string>
  /** Max file size override (e.g. '10MB' or bytes) */
  maxSize?: string | number
  /** Allowed MIME types override (e.g. ['image/*'], ['image/png', 'image/jpeg']) */
  allowedTypes?: string[]
}

/** Helper to extract files from multipart/form-data or raw request body. */
export async function readEventMultipartFormData(
  event: RequestEvent | any,
): Promise<Array<{ filename?: string; type?: string; data: Uint8Array }>> {
  const req = event.req || event.request
  if (req?.formData) {
    try {
      const fd = await req.formData()
      const parts: Array<{ filename?: string; type?: string; data: Uint8Array }> = []
      for (const [_, val] of fd.entries()) {
        if (val && typeof val === "object" && "arrayBuffer" in val) {
          const file = val as File
          parts.push({
            filename: file.name,
            type: file.type,
            data: new Uint8Array(await file.arrayBuffer()),
          })
        }
      }
      if (parts.length > 0) return parts
    } catch {}
  }

  try {
    const { readMultipartFormData } = (await import("nuxt/server")) as any
    const form = await readMultipartFormData(event)
    if (form && form.length > 0) {
      return form
        .filter((part: any) => part.filename && part.data)
        .map((part: any) => ({
          filename: part.filename,
          type: part.type,
          data: part.data instanceof Uint8Array ? part.data : new Uint8Array(part.data),
        }))
    }
  } catch {}

  return []
}

/**
 * High-level server utility to handle file uploads in custom API routes (e.g.
 * server/api/avatars.post.ts). Parses incoming multipart form data, validates, uploads to
 * Cloudflare R2, and returns uploaded file metadata.
 */
export async function handleUpload(
  event: RequestEvent,
  options: HandleUploadOptions = {},
): Promise<any> {
  const files = await readEventMultipartFormData(event)
  if (!files || files.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "No files provided in upload request",
    })
  }

  const targetFiles = options.formKey
    ? files.filter((f: any) => !f.name || f.name === options.formKey)
    : files

  if (targetFiles.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: `No file found matching formKey "${options.formKey}"`,
    })
  }

  const effectivePrefix = options.put?.prefix ?? options.dir
  const effectiveAccess = options.put?.access ?? options.access
  const effectiveMetadata = {
    ...options.customMetadata,
    ...options.put?.customMetadata,
  }

  const results: any[] = []
  for (const file of targetFiles) {
    let targetKey: string | undefined
    if (typeof options.key === "function") {
      targetKey = options.key({
        filename: file.filename || "file",
        type: file.type || "application/octet-stream",
        size: file.data.byteLength,
      })
    } else if (typeof options.key === "string") {
      targetKey = options.key
    } else if (effectivePrefix) {
      const cleanDir = effectivePrefix.replace(/^\/+|\/+$/g, "")
      const rawName = file.filename || `file-${Date.now()}`
      const cleanName = sanitizeFilename(rawName)
      const uniqueId = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
      targetKey = `${cleanDir}/${uniqueId}-${cleanName}`
    }

    const uploaded = await uploadStorageFile(
      event,
      {
        data: file.data,
        filename: file.filename,
        type: file.type,
        size: file.data.byteLength,
      },
      {
        key: targetKey,
        access: effectiveAccess,
        customMetadata: effectiveMetadata,
      },
    )
    results.push(uploaded)
  }

  if (options.multiple === false) {
    return results[0]
  }
  if (options.multiple === true) {
    return results
  }

  return results.length === 1 ? results[0] : results
}
