import { useRuntimeConfig } from "nuxt/app"
import {
  ref,
  computed,
  toValue,
  onScopeDispose,
  getCurrentScope,
  type Ref,
  type ComputedRef,
} from "vue"

import type { StorageImagePreset, BlobAccessTier } from "../../../types"

export interface UploadedFile {
  key: string
  pathname: string
  url: string
  size: number
  type: string
  etag: string
  access?: BlobAccessTier
  customMetadata?: Record<string, string>
}

export interface UploadOptions {
  filename?: string
  customMetadata?: Record<string, string>
  /** Access tier for file: 'public' | 'unlisted' | 'private' */
  access?: BlobAccessTier
  /** Use presigned URL upload directly to R2 */
  presigned?: boolean
}

export interface OpenFileDialogOptions {
  /** Accepted MIME types or extensions (e.g. 'image/*', '.png,.pdf') */
  accept?: string
  /** Allow selecting multiple files */
  multiple?: boolean
  /** Camera capture mode (e.g. 'user', 'environment') */
  capture?: string
  /** Automatically trigger upload immediately after user selects file(s) */
  upload?: boolean
}

function createPreviewUrl(file: File): string | null {
  if (typeof window !== "undefined" && window.URL && file.type.startsWith("image/")) {
    try {
      return window.URL.createObjectURL(file)
    } catch {
      return null
    }
  }
  return null
}

function revokePreviewUrl(url: string | null) {
  if (url && url.startsWith("blob:") && typeof window !== "undefined" && window.URL) {
    try {
      window.URL.revokeObjectURL(url)
    } catch {}
  }
}

function openFileDialog(options: OpenFileDialogOptions = {}): Promise<File[] | null> {
  if (typeof document === "undefined") return Promise.resolve(null)

  return new Promise((resolve) => {
    const input = document.createElement("input")
    input.type = "file"
    if (options.accept) input.accept = options.accept
    if (options.multiple) input.multiple = options.multiple
    if (options.capture) input.capture = options.capture
    input.style.display = "none"

    let resolved = false
    const cleanup = () => {
      input.remove()
      window.removeEventListener("focus", handleWindowFocus)
    }

    const handleChange = () => {
      if (resolved) return
      resolved = true
      const files = input.files ? Array.from(input.files) : []
      cleanup()
      resolve(files.length > 0 ? files : null)
    }

    const handleCancel = () => {
      if (resolved) return
      resolved = true
      cleanup()
      resolve(null)
    }

    const handleWindowFocus = () => {
      setTimeout(() => {
        if (!resolved && (!input.files || input.files.length === 0)) {
          resolved = true
          cleanup()
          resolve(null)
        }
      }, 500)
    }

    input.addEventListener("change", handleChange, { once: true })
    input.addEventListener("cancel", handleCancel, { once: true })
    window.addEventListener("focus", handleWindowFocus, { once: true })

    document.body.append(input)
    input.click()
  })
}

/** Builds an optimized image URL with Cloudflare Edge Image Resizing or query fallback. */
export function getOptimizedImageUrl(
  key: string,
  transform?: StorageImagePreset & { preset?: string },
): string {
  if (!key) return ""
  if (key.startsWith("http://") || key.startsWith("https://")) {
    return key
  }
  let storageConfig: any = {}
  try {
    const runtimeConfig = useRuntimeConfig()
    storageConfig =
      (runtimeConfig.public as any)?.flare?.storage ||
      (runtimeConfig.public as any)?.flare?.blob ||
      {}
  } catch {}

  const cdnUrl = storageConfig.cdnUrl ? String(storageConfig.cdnUrl).replace(/\/$/, "") : ""
  const cleanKey = key.replace(/^\/+/, "")
  const baseUrl = key.startsWith("/") ? key : cdnUrl ? `${cdnUrl}/${cleanKey}` : `/${cleanKey}`

  if (!transform) return baseUrl

  let appliedTransform: StorageImagePreset = { ...transform }
  if (transform.preset && storageConfig.images?.presets?.[transform.preset]) {
    appliedTransform = {
      ...storageConfig.images.presets[transform.preset],
      ...transform,
    }
  }

  const cfOpts: string[] = []
  if (appliedTransform.width) cfOpts.push(`width=${appliedTransform.width}`)
  if (appliedTransform.height) cfOpts.push(`height=${appliedTransform.height}`)
  if (appliedTransform.quality) cfOpts.push(`quality=${appliedTransform.quality}`)
  if (appliedTransform.format) cfOpts.push(`format=${appliedTransform.format}`)
  if (appliedTransform.fit) cfOpts.push(`fit=${appliedTransform.fit}`)

  if (cdnUrl && cfOpts.length > 0) {
    return `${cdnUrl}/cdn-cgi/image/${cfOpts.join(",")}/${cleanKey}`
  }

  const params = new URLSearchParams()
  if (appliedTransform.width) params.set("w", String(appliedTransform.width))
  if (appliedTransform.height) params.set("h", String(appliedTransform.height))
  if (appliedTransform.quality) params.set("q", String(appliedTransform.quality))
  if (appliedTransform.format) params.set("f", appliedTransform.format)
  if (appliedTransform.fit) params.set("fit", appliedTransform.fit)

  const qs = params.toString()
  return qs ? `${baseUrl}?${qs}` : baseUrl
}

export type UseBlobOptions = UseUploadOptions

export interface UseUploadOptions {
  /** Upload endpoint URL (e.g. '/api/avatars', '/api/upload'). Defaults to '/api/upload'. */
  url?: string | Ref<string> | (() => string)
  /** Default custom metadata */
  customMetadata?: Record<string, string>
  /** Access tier for file: 'public' | 'unlisted' | 'private' */
  access?: BlobAccessTier
  /** Extra headers to send with the upload request */
  headers?: Record<string, string>
  /** Additional form data fields to attach */
  body?: Record<string, any>
  /** File dialog accept attribute (e.g. 'image/*', '.pdf,.doc') */
  accept?: string
  /** Allow multiple files in file dialog */
  multiple?: boolean
  /** Camera capture mode (e.g. 'user', 'environment') */
  capture?: string
  /** Automatically trigger upload immediately after picking a file */
  autoUpload?: boolean
}

export interface UploadFileOptions {
  /** Override the upload endpoint for this specific call */
  url?: string
  /** Override filename */
  filename?: string
  /** Custom metadata */
  customMetadata?: Record<string, string>
  /** Access tier */
  access?: BlobAccessTier
  /** Extra headers */
  headers?: Record<string, string>
  /** Extra body fields */
  body?: Record<string, any>
}

export interface UseBlobReturn {
  /** Selected single file or null. */
  file: Ref<File | null>
  /** Selected multiple files array. */
  files: Ref<File[]>
  /** Local object URL preview for selected image. */
  preview: Ref<string | null>
  /** Opens browser native file picker dialog. */
  open: <T extends OpenFileDialogOptions>(
    opts?: T,
  ) => Promise<
    T extends { upload: true }
      ? UploadedFile | UploadedFile[] | null
      : T extends { multiple: true }
        ? File[] | null
        : File | null
  >
  /** Uploads the selected file or specified file override. */
  upload: (
    fileOrOpts?: File | Blob | UploadFileOptions,
    maybeOpts?: UploadFileOptions,
  ) => Promise<UploadedFile>
  /** Uploads multiple files simultaneously. */
  uploadMultiple: (
    filesOrOpts?: FileList | File[] | UploadFileOptions,
    maybeOpts?: UploadFileOptions,
  ) => Promise<UploadedFile[]>
  /** Removes a file by its storage key. */
  remove: (key: string) => Promise<{ success: boolean }>
  /** Generates a direct R2 presigned upload URL from the server endpoint. */
  createUploadUrl: (
    pathname: string,
    options?: { contentType?: string; expiresIn?: number | string },
  ) => Promise<{ url: string; key: string; expiresAt: number }>
  /** Whether an upload is in progress. */
  isUploading: Ref<boolean>
  /** Upload percentage progress (0 - 100). */
  progress: Ref<number>
  /** Error encountered during file upload. */
  error: Ref<Error | null>
  /** Aborts ongoing upload request. */
  abort: () => void
  /** Resets file selection, preview, and progress state. */
  reset: () => void
}

export type UseUploadReturn = UseBlobReturn

/**
 * Headless file upload and R2 blob management composable.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { open, upload, isUploading, progress, preview } = useBlob('/api/upload')
 *   </script>
 *   ```
 */
export function useBlob(
  endpointOrOptions?: string | Ref<string> | (() => string) | UseUploadOptions,
  initialOptions: UseUploadOptions = {},
): UseBlobReturn {
  const isUploading = ref(false)
  const progress = ref(0)
  const error = ref<Error | null>(null)
  let activeXhr: XMLHttpRequest | null = null

  const dialogOptions = {
    accept:
      typeof endpointOrOptions === "object" && "accept" in endpointOrOptions
        ? (endpointOrOptions as UseUploadOptions).accept
        : initialOptions.accept,
    multiple:
      typeof endpointOrOptions === "object" && "multiple" in endpointOrOptions
        ? (endpointOrOptions as UseUploadOptions).multiple
        : initialOptions.multiple,
    capture:
      typeof endpointOrOptions === "object" && "capture" in endpointOrOptions
        ? (endpointOrOptions as UseUploadOptions).capture
        : initialOptions.capture,
    autoUpload:
      typeof endpointOrOptions === "object" && "autoUpload" in endpointOrOptions
        ? (endpointOrOptions as UseUploadOptions).autoUpload
        : initialOptions.autoUpload,
  }

  const file = ref<File | null>(null)
  const files = ref<File[]>([])
  const preview = ref<string | null>(null)

  const updateSelectedFiles = (selected: File[] | null) => {
    revokePreviewUrl(preview.value)
    if (!selected || selected.length === 0) {
      file.value = null
      files.value = []
      preview.value = null
      return null
    }
    files.value = selected
    file.value = selected[0]
    preview.value = createPreviewUrl(selected[0])
    return selected
  }

  const open = async <T extends OpenFileDialogOptions>(
    opts: T = {} as T,
  ): Promise<
    T extends { upload: true }
      ? UploadedFile | UploadedFile[] | null
      : T extends { multiple: true }
        ? File[] | null
        : File | null
  > => {
    const dialogAccept = opts.accept ?? dialogOptions.accept
    const dialogMultiple = opts.multiple ?? dialogOptions.multiple ?? false
    const dialogCapture = opts.capture ?? dialogOptions.capture

    const picked = await openFileDialog({
      accept: dialogAccept,
      multiple: dialogMultiple,
      capture: dialogCapture,
    })

    if (!picked || picked.length === 0) {
      return null as any
    }

    updateSelectedFiles(picked)

    if (opts.upload || dialogOptions.autoUpload) {
      if (dialogMultiple) {
        const res = await uploadMultiple()
        return res as any
      }
      const res = await upload()
      return res as any
    }

    return (dialogMultiple ? picked : picked[0]) as any
  }

  const resolveUrl = (overrideUrl?: string): string => {
    if (overrideUrl) return overrideUrl
    if (typeof endpointOrOptions === "string") return endpointOrOptions
    if (endpointOrOptions && typeof endpointOrOptions === "function")
      return (endpointOrOptions as any)()
    if (
      endpointOrOptions &&
      typeof endpointOrOptions === "object" &&
      "value" in endpointOrOptions
    ) {
      return toValue(endpointOrOptions as any)
    }
    if (endpointOrOptions && typeof endpointOrOptions === "object" && "url" in endpointOrOptions) {
      return toValue((endpointOrOptions as UseUploadOptions).url) || "/api/upload"
    }
    return toValue(initialOptions.url) || "/api/upload"
  }

  const reset = () => {
    isUploading.value = false
    progress.value = 0
    error.value = null
    activeXhr = null
    file.value = null
    files.value = []
    revokePreviewUrl(preview.value)
    preview.value = null
  }

  const abort = () => {
    if (activeXhr) {
      activeXhr.abort()
      activeXhr = null
    }
    isUploading.value = false
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      if (activeXhr) {
        activeXhr.abort()
        activeXhr = null
      }
      revokePreviewUrl(preview.value)
    })
  }

  const upload = async (
    fileOrOpts?: File | Blob | UploadFileOptions,
    maybeOpts: UploadFileOptions = {},
  ): Promise<UploadedFile> => {
    let targetFile: File | Blob | null = null
    let opts: UploadFileOptions = {}

    if (fileOrOpts instanceof Blob || (typeof File !== "undefined" && fileOrOpts instanceof File)) {
      targetFile = fileOrOpts
      opts = maybeOpts
    } else if (fileOrOpts && typeof fileOrOpts === "object") {
      opts = fileOrOpts as UploadFileOptions
      targetFile = file.value
    } else {
      targetFile = file.value
      opts = maybeOpts
    }

    if (!targetFile) {
      const err = new Error(
        "No file selected for upload. Call open() first or pass a file to upload().",
      )
      error.value = err
      throw err
    }

    isUploading.value = true
    progress.value = 0
    error.value = null

    const targetUrl = resolveUrl(opts.url)
    const filename = opts.filename || (targetFile instanceof File ? targetFile.name : "upload")

    return new Promise<UploadedFile>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      activeXhr = xhr
      const formData = new FormData()

      formData.append("file", targetFile, filename)

      const mergedMeta = {
        ...(typeof endpointOrOptions === "object" && "customMetadata" in endpointOrOptions
          ? (endpointOrOptions as UseUploadOptions).customMetadata
          : {}),
        ...initialOptions.customMetadata,
        ...opts.customMetadata,
      }
      if (Object.keys(mergedMeta).length > 0) {
        formData.append("metadata", JSON.stringify(mergedMeta))
      }

      const mergedBody = {
        ...(typeof endpointOrOptions === "object" && "body" in endpointOrOptions
          ? (endpointOrOptions as UseUploadOptions).body
          : {}),
        ...initialOptions.body,
        ...opts.body,
      }
      for (const [k, v] of Object.entries(mergedBody)) {
        formData.append(k, typeof v === "object" ? JSON.stringify(v) : String(v))
      }

      xhr.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable) {
          progress.value = Math.round((event.loaded / event.total) * 100)
        }
      })

      xhr.addEventListener("load", () => {
        isUploading.value = false
        activeXhr = null
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText)
            const result = data.files ? data.files[0] : Array.isArray(data) ? data[0] : data
            resolve(result)
          } catch (err: any) {
            error.value = err
            reject(err)
          }
        } else {
          const err = new Error(xhr.responseText || `Upload failed with HTTP ${xhr.status}`)
          error.value = err
          reject(err)
        }
      })

      xhr.addEventListener("error", () => {
        isUploading.value = false
        activeXhr = null
        const err = new Error("Network error during file upload")
        error.value = err
        reject(err)
      })

      xhr.addEventListener("abort", () => {
        isUploading.value = false
        activeXhr = null
        const err = new Error("File upload aborted")
        error.value = err
        reject(err)
      })

      const targetAccess =
        opts.access ||
        (typeof endpointOrOptions === "object" && "access" in endpointOrOptions
          ? (endpointOrOptions as UseUploadOptions).access
          : initialOptions.access)
      const finalUrl = targetAccess
        ? `${targetUrl}${targetUrl.includes("?") ? "&" : "?"}access=${targetAccess}`
        : targetUrl

      xhr.open("POST", finalUrl)
      xhr.withCredentials = true

      const mergedHeaders = {
        ...(typeof endpointOrOptions === "object" && "headers" in endpointOrOptions
          ? (endpointOrOptions as UseUploadOptions).headers
          : {}),
        ...initialOptions.headers,
        ...opts.headers,
      }
      for (const [k, v] of Object.entries(mergedHeaders)) {
        xhr.setRequestHeader(k, v)
      }

      xhr.send(formData)
    })
  }

  const uploadMultiple = async (
    filesOrOpts?: FileList | File[] | UploadFileOptions,
    maybeOpts: UploadFileOptions = {},
  ): Promise<UploadedFile[]> => {
    let targetFiles: File[] = []
    let opts = maybeOpts

    if (
      Array.isArray(filesOrOpts) ||
      (typeof FileList !== "undefined" && filesOrOpts instanceof FileList)
    ) {
      targetFiles = Array.from(filesOrOpts as any)
    } else if (filesOrOpts && typeof filesOrOpts === "object") {
      opts = filesOrOpts as UploadFileOptions
      targetFiles = files.value
    } else {
      targetFiles = files.value
    }

    if (targetFiles.length === 0) {
      isUploading.value = false
      return []
    }

    isUploading.value = true
    progress.value = 0
    error.value = null

    const fileArray = targetFiles
    const targetUrl = resolveUrl(opts.url)

    return new Promise<UploadedFile[]>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      activeXhr = xhr
      const formData = new FormData()

      for (const file of fileArray) {
        formData.append("files", file, file.name)
      }

      const mergedMeta = {
        ...(typeof endpointOrOptions === "object" && "customMetadata" in endpointOrOptions
          ? (endpointOrOptions as UseUploadOptions).customMetadata
          : {}),
        ...initialOptions.customMetadata,
        ...opts.customMetadata,
      }
      if (Object.keys(mergedMeta).length > 0) {
        formData.append("metadata", JSON.stringify(mergedMeta))
      }

      const mergedBody = {
        ...(typeof endpointOrOptions === "object" && "body" in endpointOrOptions
          ? (endpointOrOptions as UseUploadOptions).body
          : {}),
        ...initialOptions.body,
        ...opts.body,
      }
      for (const [k, v] of Object.entries(mergedBody)) {
        formData.append(k, typeof v === "object" ? JSON.stringify(v) : String(v))
      }

      xhr.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable) {
          progress.value = Math.round((event.loaded / event.total) * 100)
        }
      })

      xhr.addEventListener("load", () => {
        isUploading.value = false
        activeXhr = null
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText)
            const result = Array.isArray(data) ? data : data.files || [data]
            resolve(result)
          } catch (err: any) {
            error.value = err
            reject(err)
          }
        } else {
          const err = new Error(xhr.responseText || `Upload failed with HTTP ${xhr.status}`)
          error.value = err
          reject(err)
        }
      })

      xhr.addEventListener("error", () => {
        isUploading.value = false
        activeXhr = null
        const err = new Error("Network error during multi-file upload")
        error.value = err
        reject(err)
      })

      xhr.addEventListener("abort", () => {
        isUploading.value = false
        activeXhr = null
        const err = new Error("Multi-file upload aborted")
        error.value = err
        reject(err)
      })

      const targetAccess =
        opts.access ||
        (typeof endpointOrOptions === "object" && "access" in endpointOrOptions
          ? (endpointOrOptions as UseUploadOptions).access
          : initialOptions.access)
      const finalUrl = targetAccess
        ? `${targetUrl}${targetUrl.includes("?") ? "&" : "?"}access=${targetAccess}`
        : targetUrl

      xhr.open("POST", finalUrl)
      xhr.withCredentials = true

      const mergedHeaders = {
        ...(typeof endpointOrOptions === "object" && "headers" in endpointOrOptions
          ? (endpointOrOptions as UseUploadOptions).headers
          : {}),
        ...initialOptions.headers,
        ...opts.headers,
      }
      for (const [k, v] of Object.entries(mergedHeaders)) {
        xhr.setRequestHeader(k, v)
      }

      xhr.send(formData)
    })
  }

  /** Removes a file by its URL path or storage key. */
  const remove = async (key: string): Promise<{ success: boolean }> => {
    const targetUrl = key.startsWith("/") ? key : `/${key.replace(/^\/+/, "")}`
    return (await $fetch(targetUrl, {
      method: "DELETE",
      credentials: "include",
    })) as { success: boolean }
  }

  return {
    file,
    files,
    preview,
    open,
    upload,
    uploadMultiple,
    remove,
    createUploadUrl,
    isUploading,
    progress,
    error,
    abort,
    reset,
  }
}

export const useUpload = useBlob

/** Request a direct R2 presigned upload URL from the server endpoint. */
export async function createUploadUrl(
  pathname: string,
  options?: { contentType?: string; expiresIn?: number | string },
): Promise<{ url: string; key: string; expiresAt: number }> {
  let storageConfig: any = {}
  try {
    const runtimeConfig = useRuntimeConfig()
    storageConfig =
      (runtimeConfig.public as any)?.flare?.storage ||
      (runtimeConfig.public as any)?.flare?.blob ||
      {}
  } catch {}
  const prefix = storageConfig.prefix || "/api/storage"

  return (await $fetch(`${prefix}/presigned-r2`, {
    method: "POST",
    body: {
      pathname,
      ...options,
    },
  })) as { url: string; key: string; expiresAt: number }
}

/**
 * Composable to resolve an R2 blob URL with optional image transforms or presets. Accepts string,
 * ref, or getter for full Vue reactivity.
 */
export function useBlobUrl(
  key: string | Ref<string> | (() => string),
  transform?:
    | (StorageImagePreset & { preset?: string })
    | Ref<(StorageImagePreset & { preset?: string }) | undefined>
    | (() => (StorageImagePreset & { preset?: string }) | undefined),
): ComputedRef<string> {
  return computed(() => {
    const rawKey = toValue(key)
    if (!rawKey) return ""
    const rawTransform = toValue(transform)
    return getOptimizedImageUrl(rawKey, rawTransform)
  })
}

/** Helper to get a direct URL from an R2 key or pathname. */
export function getBlobUrl(
  key: string,
  transform?: StorageImagePreset & { preset?: string },
): string {
  return getOptimizedImageUrl(key, transform)
}

export { useResumableUpload } from "./resumable-upload"
