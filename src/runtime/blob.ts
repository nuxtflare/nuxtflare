import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type { CFEvent } from "./types/index"
import type {
  NuxtFlareBlob,
  NuxtFlareStorage,
  R2Bucket,
  R2Object,
  R2ObjectBody,
  R2ListOptions,
  R2PutOptions,
  BlobObject,
  BlobListResult,
  BlobPutOptions,
  BlobCopyOptions,
  BlobServeOptions,
  BlobEnsureOptions,
  BlobHandleUploadOptions,
  StorageObject,
  StorageListResult,
} from "./types/r2"

function createHttpError(
  statusCode: number,
  statusMessage: string,
): Error & { statusCode: number; statusMessage: string } {
  const err = new Error(statusMessage) as any
  err.statusCode = statusCode
  err.statusMessage = statusMessage
  return err
}

/**
 * Decodes a URL-encoded pathname exactly once, normalising it for R2. Prevents double-decoding
 * issues when pathnames arrive pre-encoded from HTTP routes.
 */
function decodePathname(pathname: string): string {
  if (!pathname || typeof pathname !== "string") {
    return pathname
  }
  try {
    return decodeURIComponent(pathname)
  } catch {
    // If decoding fails (malformed %), return as-is — assertValidPathname will catch it
    return pathname
  }
}

/**
 * Validates a blob pathname against directory traversal, control characters, and other malformed
 * inputs. Throws HTTP 400 on invalid paths.
 *
 * Rules (mirrors NuxtHub PR #938):
 *
 * - Must be a non-empty string
 * - No path segment may be `.` or `..`
 * - No null bytes or ASCII control characters (0x00–0x1f, 0x7f)
 * - Must not start or end with `/`
 */
function assertValidPathname(pathname: string): void {
  if (!pathname || typeof pathname !== "string") {
    throw createHttpError(400, "Blob pathname must be a non-empty string")
  }

  // Control characters (including null byte)
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(pathname)) {
    throw createHttpError(400, `Blob pathname contains invalid control characters: "${pathname}"`)
  }

  // Leading or trailing slash
  if (pathname.startsWith("/") || pathname.endsWith("/")) {
    throw createHttpError(400, `Blob pathname must not start or end with "/": "${pathname}"`)
  }

  // Directory traversal segments
  const segments = pathname.split("/")
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      throw createHttpError(
        400,
        `Blob pathname contains invalid path segment "${segment}": "${pathname}"`,
      )
    }
  }
}

/**
 * Parses a human-readable duration string ("15 minutes", "1h", "2 days") into seconds. Falls back
 * to treating the string as a raw number if no unit is found.
 */
function parseDurationToSeconds(input: string): number {
  const s = input.trim().toLowerCase()
  const match = s.match(
    /^(\d+(?:\.\d+)?)\s*(s|sec|second|seconds|m|min|minute|minutes|h|hr|hour|hours|d|day|days|w|week|weeks)?$/,
  )
  if (!match) return parseInt(s, 10) || 900
  const n = parseFloat(match[1])
  const unit = match[2] || "s"
  if (unit.startsWith("w")) return Math.round(n * 7 * 24 * 3600)
  if (unit.startsWith("d")) return Math.round(n * 24 * 3600)
  if (unit.startsWith("h")) return Math.round(n * 3600)
  if (unit.startsWith("m")) return Math.round(n * 60)
  return Math.round(n)
}

export interface BlobBucketConfig {
  /** Cloudflare R2 binding name override (defaults to `BLOB` or `<NAME>_BLOB`) */
  binding?: string
  /** Cloudflare R2 bucket name override */
  bucket?: string
  /** Base route prefix override */
  prefix?: string
  /** Public CDN URL prefix for this bucket */
  cdnUrl?: string
  /** Maximum upload size (e.g. `'50MB'`) */
  maxSize?: string | number
  /** Allowed MIME types (e.g. `['image/*', 'video/*']`) */
  allowedTypes?: string[]
  /** Directory scoping (`'org' | 'user' | 'public'`) */
  scope?: "org" | "user" | "public"
  /** Default access tier (`'public' | 'unlisted' | 'private'`) */
  access?: "public" | "unlisted" | "private"
}

/**
 * Define a typed Cloudflare R2 Blob bucket configuration in `blob/*.ts`.
 *
 * @example
 *   ;```ts
 *   export default defineBlob({
 *     maxSize: "50MB",
 *     allowedTypes: ["image/*", "video/*"],
 *     access: "public",
 *   })
 *   ```
 */
export function defineBlob(config?: BlobBucketConfig): BlobBucketConfig {
  return config ?? {}
}

/** Returns the raw Cloudflare R2Bucket binding from the active environment. */
export function getR2Binding(bindingName?: string, event?: CFEvent): R2Bucket {
  const resolvedBinding = resolveRuntimeBinding("blob", bindingName, "BLOB")
  const env = getCloudflareEnv(event)
  let binding = env[resolvedBinding]
  if (!binding && bindingName) {
    const upper = bindingName.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
    binding = env[`${upper}_BLOB`] || env[`${upper}_R2`] || env[`BLOB_${upper}`] || env[upper]
  }
  binding = binding || env["STORAGE"] || env["BLOB"]

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare R2 binding "${resolvedBinding}" was not found. ` +
        `Check your wrangler.json or FLARE_BLOB_BINDING environment variable.`,
    )
  }

  return binding as R2Bucket
}

/** Parses size strings like '2MB', '500KB', '1GB' into integer bytes. */
export function parseByteSize(size: string | number): number {
  if (typeof size === "number") return size
  const match = size.trim().match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i)
  if (!match) return Number(size) || 0
  const num = parseFloat(match[1])
  const unit = match[2]?.toLowerCase() || "b"
  const multipliers: Record<string, number> = {
    b: 1,
    kb: 1024,
    mb: 1024 * 1024,
    gb: 1024 * 1024 * 1024,
  }
  return Math.round(num * (multipliers[unit] || 1))
}

function matchesMimeType(actual: string, pattern: string): boolean {
  if (pattern === "*/*" || pattern === "*") return true
  if (pattern.endsWith("/*")) {
    const base = pattern.split("/")[0]
    return actual.startsWith(`${base}/`)
  }
  return actual.toLowerCase() === pattern.toLowerCase()
}

/**
 * Validates a file against size and MIME type constraints. Throws HTTP 413 (Payload Too Large) or
 * 415 (Unsupported Media Type).
 */
export function ensureBlob(
  file: { size?: number; type?: string; name?: string },
  options: BlobEnsureOptions,
): void {
  if (options.maxSize !== undefined && file.size !== undefined) {
    const maxBytes = parseByteSize(options.maxSize)
    if (file.size > maxBytes) {
      throw createHttpError(413, `File exceeds maximum allowed size of ${options.maxSize}`)
    }
  }

  if (options.types && file.type) {
    const allowed = Array.isArray(options.types) ? options.types : [options.types]
    const isAllowed = allowed.some((pat) => matchesMimeType(file.type!, pat))
    if (!isAllowed) {
      throw createHttpError(
        415,
        `Unsupported file type "${file.type}". Allowed: ${allowed.join(", ")}`,
      )
    }
  }
}

async function getEventFormData(event: CFEvent): Promise<FormData> {
  const req = (event as any).req || (event as any).node?.req || event
  if (typeof req?.formData === "function") {
    return await req.formData()
  }
  if (typeof (event as any).formData === "function") {
    return await (event as any).formData()
  }
  throw createHttpError(400, "Current request does not contain valid multipart/form-data")
}

/** Infer content-type from file extension when not explicitly provided. */
function inferContentType(pathname: string): string | undefined {
  const ext = pathname.split(".").pop()?.toLowerCase()
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    ico: "image/x-icon",
    avif: "image/avif",
    pdf: "application/pdf",
    txt: "text/plain",
    html: "text/html",
    css: "text/css",
    js: "text/javascript",
    mjs: "text/javascript",
    json: "application/json",
    xml: "application/xml",
    csv: "text/csv",
    md: "text/markdown",
    mp4: "video/mp4",
    webm: "video/webm",
    mp3: "audio/mpeg",
    ogg: "audio/ogg",
    wav: "audio/wav",
    zip: "application/zip",
    gz: "application/gzip",
    tar: "application/x-tar",
    woff: "font/woff",
    woff2: "font/woff2",
    ttf: "font/ttf",
    otf: "font/otf",
  }
  return ext ? map[ext] : undefined
}

/** Creates a typed Blob/R2 interface for a specific binding and optional event. */
export function createBlob(bindingName?: string, event?: CFEvent): NuxtFlareBlob {
  const resolvedBinding = resolveRuntimeBinding("blob", bindingName, "BLOB")

  const getR2 = () => getR2Binding(resolvedBinding, event)

  return {
    put: async (
      pathname: string,
      data: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | Uint8Array,
      options?: BlobPutOptions,
    ): Promise<R2Object & { pathname: string }> => {
      const r2 = getR2()
      let decoded = decodePathname(pathname)
      if (options?.addRandomSuffix) {
        const ext = decoded.includes(".") ? `.${decoded.split(".").pop()}` : ""
        const base = decoded.includes(".") ? decoded.slice(0, decoded.lastIndexOf(".")) : decoded
        decoded = `${base}-${crypto.randomUUID().slice(0, 8)}${ext}`
      }
      assertValidPathname(decoded)
      const contentType = options?.contentType || inferContentType(decoded)
      const res = await r2.put(decoded, data as any, {
        httpMetadata: {
          ...options?.httpMetadata,
          ...(contentType ? { contentType } : {}),
        },
        customMetadata: options?.customMetadata,
      })
      return Object.assign(res, { pathname: decoded })
    },

    get: async (pathname: string): Promise<R2ObjectBody | null> => {
      const r2 = getR2()
      const decoded = decodePathname(pathname)
      assertValidPathname(decoded)
      return await r2.get(decoded)
    },

    text: async (pathname: string): Promise<string | null> => {
      const r2 = getR2()
      const decoded = decodePathname(pathname)
      assertValidPathname(decoded)
      const obj = await r2.get(decoded)
      return obj ? await obj.text() : null
    },

    json: async <T = unknown>(pathname: string): Promise<T | null> => {
      const r2 = getR2()
      const decoded = decodePathname(pathname)
      assertValidPathname(decoded)
      const obj = await r2.get(decoded)
      return obj ? await obj.json<T>() : null
    },

    arrayBuffer: async (pathname: string): Promise<ArrayBuffer | null> => {
      const r2 = getR2()
      const decoded = decodePathname(pathname)
      assertValidPathname(decoded)
      const obj = await r2.get(decoded)
      return obj ? await obj.arrayBuffer() : null
    },

    has: async (pathname: string): Promise<boolean> => {
      const r2 = getR2()
      const decoded = decodePathname(pathname)
      assertValidPathname(decoded)
      const head = await r2.head(decoded)
      return head !== null
    },

    head: async (pathname: string): Promise<R2Object | null> => {
      const r2 = getR2()
      const decoded = decodePathname(pathname)
      assertValidPathname(decoded)
      return await r2.head(decoded)
    },

    delete: async (pathname: string | string[]): Promise<void> => {
      const r2 = getR2()
      if (Array.isArray(pathname)) {
        const decoded = pathname.map((p) => {
          const d = decodePathname(p)
          assertValidPathname(d)
          return d
        })
        await r2.delete(decoded)
      } else {
        const decoded = decodePathname(pathname)
        assertValidPathname(decoded)
        await r2.delete(decoded)
      }
    },

    list: async (options?: R2ListOptions): Promise<BlobListResult> => {
      const r2 = getR2()
      const result = await r2.list(options)
      const blobs = (result.objects || []).map((o) => {
        const item = o as any
        item.pathname = o.key
        item.contentType = o.httpMetadata?.contentType
        return item as BlobObject
      })
      return Object.assign(result, { blobs })
    },

    copy: async (
      sourceKey: string,
      destinationKey: string,
      options?: BlobCopyOptions,
    ): Promise<R2Object & { pathname: string; contentType?: string }> => {
      const r2 = getR2()
      const decodedSource = decodePathname(sourceKey)
      const decodedDest = decodePathname(destinationKey)
      assertValidPathname(decodedSource)
      assertValidPathname(decodedDest)

      const sourceObj = await r2.get(decodedSource)
      if (!sourceObj) {
        throw createHttpError(404, `Source blob not found: "${decodedSource}"`)
      }

      const contentType =
        options?.contentType || sourceObj.httpMetadata?.contentType || inferContentType(decodedDest)

      const mergedHttpMetadata = {
        ...sourceObj.httpMetadata,
        ...options?.httpMetadata,
        ...(contentType ? { contentType } : {}),
      }

      const mergedCustomMetadata = {
        ...sourceObj.customMetadata,
        ...options?.customMetadata,
      }

      const res = await r2.put(decodedDest, sourceObj.body, {
        httpMetadata: mergedHttpMetadata,
        customMetadata:
          Object.keys(mergedCustomMetadata).length > 0 ? mergedCustomMetadata : undefined,
      })

      return Object.assign(res, { pathname: decodedDest, contentType })
    },

    url: (pathname: string): string => {
      const decoded = decodePathname(pathname).replace(/^\/+/, "")
      const env = (globalThis as any).process?.env || {}
      const cdn =
        env.NUXT_PUBLIC_FLARE_BLOB_CDN_URL ||
        env.FLARE_BLOB_CDN_URL ||
        env.NUXT_PUBLIC_FLARE_STORAGE_CDN_URL
      if (cdn) {
        return `${cdn.replace(/\/$/, "")}/${decoded}`
      }
      const prefix = env.FLARE_STORAGE_PREFIX || "/api/storage"
      return `${prefix}/file/${decoded}`
    },

    bucket: (bindingName: string): NuxtFlareBlob => {
      return createBlob(bindingName, event)
    },

    serve: async (
      event: CFEvent,
      pathname: string,
      options?: BlobServeOptions,
    ): Promise<Response> => {
      const r2 = getR2()
      const req = (event as any).req as Request | undefined

      const decoded = decodePathname(pathname)
      assertValidPathname(decoded)

      const rangeHeader = req?.headers?.get("range")
      let r2Range: any = undefined
      let isRange = false

      if (rangeHeader && rangeHeader.startsWith("bytes=")) {
        const rangeVal = rangeHeader.slice(6).trim()
        const [startStr, endStr] = rangeVal.split("-")
        const start = startStr ? parseInt(startStr, 10) : undefined
        const end = endStr ? parseInt(endStr, 10) : undefined

        if (
          start !== undefined &&
          end !== undefined &&
          !isNaN(start) &&
          !isNaN(end) &&
          end >= start
        ) {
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

      const object = await r2.get(decoded, r2Range ? ({ range: r2Range } as any) : undefined)

      if (!object) {
        return new Response("Not Found", { status: 404 })
      }

      const etag = object.httpEtag || object.etag || ""
      const ifNoneMatch = req?.headers?.get("if-none-match")?.replace(/^W\//, "").replace(/"/g, "")
      const cleanEtag = etag.replace(/^W\//, "").replace(/"/g, "")

      const headers = new Headers()
      ;(object as any).writeHttpMetadata?.(headers)

      headers.set("accept-ranges", "bytes")

      // Security hardening: Prevent MIME-sniffing and Stored XSS
      headers.set("x-content-type-options", "nosniff")

      if (etag) {
        headers.set("etag", etag.startsWith('"') ? etag : `"${etag}"`)
      }

      if (options?.cacheControl) {
        headers.set("cache-control", options.cacheControl)
      } else if (!headers.has("cache-control")) {
        headers.set("cache-control", "public, max-age=31536000, immutable")
      }

      if (options?.contentDisposition) {
        headers.set("content-disposition", options.contentDisposition)
      } else {
        const ct = (headers.get("content-type") || "").toLowerCase()
        // Prevent SVG/HTML stored XSS execution in direct browser navigations
        if (ct.includes("text/html") || ct.includes("image/svg+xml")) {
          headers.set("content-disposition", "attachment")
        }
      }

      // 304 Not Modified when ETag matches
      if (ifNoneMatch && cleanEtag && (ifNoneMatch === cleanEtag || ifNoneMatch === "*")) {
        return new Response(null, { status: 304, headers })
      }

      // 416 Range Not Satisfiable: a range was requested but R2 could not honor it (e.g. the
      // requested offset is beyond the object size). Per RFC 7233, signal the full object size.
      if (isRange && !(object as any).range) {
        return new Response(null, {
          status: 416,
          headers: {
            "content-range": `bytes */${object.size}`,
            "accept-ranges": "bytes",
          },
        })
      }

      if (isRange && (object as any).range) {
        const offset = (object as any).range.offset ?? 0
        const length = (object as any).range.length ?? object.size
        const end = offset + length - 1
        headers.set("content-range", `bytes ${offset}-${end}/${object.size}`)
        headers.set("content-length", String(length))
        return new Response((object as R2ObjectBody).body, { status: 206, headers })
      }

      return new Response((object as R2ObjectBody).body, { headers })
    },

    handleUpload: async (
      event: CFEvent,
      options?: BlobHandleUploadOptions,
    ): Promise<(R2Object & { pathname: string }) & Array<R2Object & { pathname: string }>> => {
      const formData = await getEventFormData(event)
      let targetFile: File | null = null

      if (options?.formKey) {
        const val = formData.get(options.formKey)
        if (val && typeof (val as any).arrayBuffer === "function") {
          targetFile = val as File
        }
      } else {
        for (const [, val] of formData.entries()) {
          if (val && typeof (val as any).arrayBuffer === "function") {
            targetFile = val as File
            break
          }
        }
      }

      if (!targetFile) {
        throw createHttpError(400, "No file was found in the upload request")
      }

      if (options?.ensure) {
        ensureBlob(targetFile, options.ensure)
      }

      let pathname: string
      if (typeof options?.pathname === "function") {
        pathname = options.pathname(targetFile)
      } else if (typeof options?.pathname === "string") {
        pathname = options.pathname
      } else {
        const safeName = targetFile.name?.replace(/[^a-zA-Z0-9._-]/g, "_") || "file"
        const prefix = options?.prefix || options?.put?.prefix || ""
        const cleanPrefix = prefix ? (prefix.endsWith("/") ? prefix : `${prefix}/`) : ""
        const suffix = options?.put?.addRandomSuffix ? `-${crypto.randomUUID().slice(0, 8)}` : ""
        pathname = `${cleanPrefix}${Date.now()}${suffix}-${safeName}`
      }

      const mergedMeta = {
        ...options?.customMetadata,
        ...options?.put?.customMetadata,
      }

      const r2Object = await createBlob(bindingName, event).put(pathname, targetFile, {
        contentType: targetFile.type || undefined,
        customMetadata: Object.keys(mergedMeta).length > 0 ? mergedMeta : undefined,
      })

      const storageUrl = `/api/storage/file/${pathname}`

      const uploaded = {
        ...r2Object,
        pathname,
        url: storageUrl,
        contentType: targetFile.type || undefined,
      }

      return Object.assign([uploaded], uploaded) as any
    },

    createMultipartUpload: async (pathname: string, options?: R2PutOptions): Promise<any> => {
      const r2 = getR2()
      const decoded = decodePathname(pathname)
      assertValidPathname(decoded)
      return await (r2 as any).createMultipartUpload(decoded, options)
    },

    resumeMultipartUpload: (pathname: string, uploadId: string): any => {
      const r2 = getR2()
      const decoded = decodePathname(pathname)
      assertValidPathname(decoded)
      return (r2 as any).resumeMultipartUpload(decoded, uploadId)
    },

    createUploadUrl: async (
      pathname: string,
      options?: { expiresIn?: string | number; contentType?: string },
    ): Promise<{ url: string; key: string; expiresAt: number }> => {
      const r2 = getR2()
      const decoded = decodePathname(pathname)
      assertValidPathname(decoded)

      const rawExpiry = options?.expiresIn ?? 900
      const expiresInSec =
        typeof rawExpiry === "number" ? rawExpiry : parseDurationToSeconds(rawExpiry)

      const putOptions: Record<string, any> = {
        expiresIn: expiresInSec,
        method: "PUT",
      }
      if (options?.contentType) {
        putOptions.httpHeaders = { "Content-Type": options.contentType }
      }

      const url: string =
        typeof (r2 as any).createPresignedUrl === "function"
          ? await (r2 as any).createPresignedUrl(decoded, putOptions)
          : `https://mock-r2.cloudflarestorage.com/${encodeURIComponent(decoded)}?expires=${expiresInSec}`

      return {
        url,
        key: decoded,
        expiresAt: Date.now() + expiresInSec * 1000,
      }
    },

    raw: (bName?: string): R2Bucket => {
      return getR2Binding(bName || resolvedBinding, event)
    },
  }
}

/**
 * Access a typed Cloudflare R2 Blob instance in server routes and handlers.
 *
 * @param bindingName Optional R2 binding name (defaults to configured binding or 'BLOB')
 * @param event Optional event context
 */
export const handleBlob: (bindingName?: string, event?: CFEvent) => NuxtFlareBlob = createBlob

/** Access a Cloudflare R2 Blob instance by name/binding on the server. */
export const useBlob: (bindingName?: string, event?: CFEvent) => NuxtFlareBlob = createBlob

const _defaultBlob: NuxtFlareBlob = createBlob()
const _blobCallable = function (name?: string): NuxtFlareBlob {
  if (!name) return _defaultBlob
  const registered = (globalThis as any).__flare_blob_clients__?.[name]
  if (registered) return registered
  return createBlob(name)
}

/**
 * Auto-imported `blob` instance for direct Cloudflare R2 Blob operations, or `blob("name")` for
 * secondary buckets.
 */
export const blob: NuxtFlareBlob & ((name?: string) => NuxtFlareBlob) = new Proxy(
  _blobCallable as any,
  {
    get(_target, prop) {
      const val = (_defaultBlob as any)[prop]
      return typeof val === "function" ? val.bind(_defaultBlob) : val
    },
    apply(_target, _thisArg, args: [string?]) {
      return _blobCallable(args[0])
    },
  },
)

/** Auto-imported `storage` instance — alias for `blob` providing Void Cloud (`void/storage`) parity. */
export const storage: NuxtFlareBlob = blob

/** Alias for createBlob */
export const createStorage: typeof createBlob = createBlob

/** Alias for handleBlob */
export const handleStorage: typeof handleBlob = handleBlob

export type {
  NuxtFlareBlob,
  NuxtFlareStorage,
  StorageObject,
  StorageListResult,
  BlobCopyOptions,
  BlobPutOptions,
  BlobServeOptions,
  BlobListResult,
  BlobObject,
}
