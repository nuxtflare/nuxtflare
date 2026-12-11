import { ref } from "vue"

import { useUpload, type UploadedFile, type UploadOptions } from "./storage"

/** Reads a File object and converts it to a Base64 Data URL string. */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("Not an image file"))
      return
    }
    const reader = new FileReader()
    reader.onload = (e) => resolve(e.target?.result as string)
    reader.onerror = () => reject(new Error("Failed to read file"))
    reader.readAsDataURL(file)
  })
}

/**
 * Loads a remote URL and converts it to a Base64 Data URL using a Canvas. Assumes the server allows
 * Cross-Origin requests.
 */
export function urlToDataUrl(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.onload = () => {
      const canvas = document.createElement("canvas")
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        reject(new Error("Canvas context failed"))
        return
      }
      ctx.drawImage(img, 0, 0)
      resolve(canvas.toDataURL())
    }
    img.onerror = () => reject(new Error("Failed to load image from URL"))
    img.src = url
  })
}

/**
 * Converts a Base64 Data URL to a native JavaScript File object. Optionally re-encodes the image to
 * a target MIME format/quality using Canvas.
 */
export function dataUrlToFile(
  dataUrl: string,
  filename = "image",
  targetFormat?: string,
  targetQuality = 0.9,
): Promise<File | null> {
  const decodeDataUrl = (url: string): File | null => {
    const parts = url.split(",")
    const header = parts[0] || ""
    const data = parts[1] || ""
    if (!data) return null

    const mime = header.match(/:(.*?);/)?.[1] ?? "image/png"
    const bytes = atob(data)
    const buf = new Uint8Array(bytes.length)
    for (let i = 0; i < bytes.length; i++) buf[i] = bytes.charCodeAt(i)

    const ext = mime.split("/")[1] || "png"
    const cleanName = filename.replace(/\.[^.]+$/, "")
    return new File([buf], `${cleanName}.${ext}`, { type: mime })
  }

  if (!targetFormat || dataUrl.startsWith(`data:${targetFormat};`)) {
    return Promise.resolve(decodeDataUrl(dataUrl))
  }

  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.onload = () => {
      const c = document.createElement("canvas")
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext("2d")
      if (!ctx) return resolve(null)

      ctx.drawImage(img, 0, 0)
      const newDataUrl = c.toDataURL(targetFormat, targetQuality)
      resolve(decodeDataUrl(newDataUrl))
    }
    img.onerror = () => resolve(null)
    img.src = dataUrl
  })
}

/** Triggers a native browser download prompt for a File or Blob object. */
export function downloadStudioFile(file: File | Blob, filename?: string): void {
  if (typeof document === "undefined") return
  const url = URL.createObjectURL(file)
  const a = document.createElement("a")
  a.href = url
  a.download = filename || (file instanceof File ? file.name : "download")
  document.body.append(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/**
 * Parses aspect ratio strings ("aspect-square", "16:9", "3/2", "1") or numbers into a numeric
 * ratio.
 */
export function parseAspectRatio(val: string | number | null | undefined): number | null {
  if (val === null || val === undefined || val === "aspect-auto" || val === "auto") return null
  if (typeof val === "number") return Number.isFinite(val) && val > 0 ? val : null

  const v = val.trim().toLowerCase()
  if (["aspect-square", "square", "1", "1/1", "1:1"].includes(v)) return 1
  if (v === "aspect-video" || v === "video") return 16 / 9

  if (v.includes("/") || v.includes(":")) {
    const delimiter = v.includes("/") ? "/" : ":"
    const parts = v.split(delimiter)
    if (parts.length === 2) {
      const w = Number(parts[0])
      const h = Number(parts[1])
      if (!Number.isNaN(w) && !Number.isNaN(h) && h > 0 && w > 0) return w / h
    }
  }

  const num = Number(v)
  return !Number.isNaN(num) && num > 0 ? num : null
}

export interface StudioUploadOptions extends UploadOptions {
  /** Upload endpoint (defaults to NuxtFlare Blob storage endpoint) */
  endpoint?: string
  /** Target MIME format when converting a dataUrl before upload */
  format?: string
  /** Output quality (0-1) when converting a dataUrl */
  quality?: number
}

/**
 * Composable for uploading studio outputs (File or Base64 Data URL) directly to NuxtFlare Blob
 * storage.
 */
export function useStudioUpload(defaultOptions: StudioUploadOptions = {}) {
  const { endpoint = "/api/storage/upload", ...baseUploadOptions } = defaultOptions
  const { upload, isUploading, progress, error } = useUpload(endpoint, baseUploadOptions)
  const lastUploaded = ref<UploadedFile | null>(null)

  async function uploadFile(file: File, options: UploadOptions = {}): Promise<UploadedFile> {
    const res = await upload(file, { ...baseUploadOptions, ...options })
    const uploaded = Array.isArray(res) ? res[0] : res
    lastUploaded.value = uploaded
    return uploaded
  }

  async function uploadDataUrl(
    dataUrl: string,
    filename = "image",
    options: StudioUploadOptions = {},
  ): Promise<UploadedFile> {
    const file = await dataUrlToFile(
      dataUrl,
      filename,
      options.format ?? defaultOptions.format,
      options.quality ?? defaultOptions.quality,
    )
    if (!file) {
      throw new Error("Failed to convert image data URL to File")
    }
    return uploadFile(file, options)
  }

  return {
    uploadFile,
    uploadDataUrl,
    isUploading,
    uploading: isUploading,
    progress,
    error,
    lastUploaded,
  }
}
