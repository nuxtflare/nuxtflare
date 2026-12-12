export interface StorageImagePreset {
  width?: number
  height?: number
  quality?: number
  format?: "webp" | "avif" | "jpeg" | "png"
  fit?: "cover" | "contain" | "scale-down" | "crop" | "pad"
}

export type BlobAccessTier = "public" | "unlisted" | "private"

export interface SignedDownloadUrlOptions {
  /** Expiration duration (e.g. '1h', '15m', '7d', or seconds) */
  expiresIn?: string | number
  /** Force browser download attachment */
  download?: boolean
  /** Custom download filename override */
  filename?: string
}

export interface StorageOptions {
  /**
   * Custom Cloudflare R2 binding name.
   *
   * @default "BLOB"
   */
  binding?: string

  /**
   * Base route prefix for auto-injected storage endpoints.
   *
   * @default "/api/storage"
   */
  prefix?: string

  /**
   * Custom public CDN domain or URL prefix (e.g. 'https://cdn.example.com'). If omitted, files are
   * served through your app's own route.
   */
  cdnUrl?: string

  /**
   * Maximum allowed file upload size. Accepts number (bytes) or human string (e.g. '10MB',
   * '500KB').
   *
   * @default "20MB"
   */
  maxSize?: string | number

  /**
   * Allowed MIME types for uploaded files (e.g. ['image/*', 'application/pdf']).
   *
   * @default ["*"]
   */
  allowedTypes?: string[]

  /**
   * Automatic directory scoping for multi-tenancy.
   *
   * - 'org': files stored under `org_${orgId}/`
   * - 'user': files stored under `user_${userId}/`
   * - 'public': files stored directly under root prefix
   *
   * @default "public"
   */
  scope?: "org" | "user" | "public"

  /**
   * Default access tier for newly uploaded files.
   *
   * - 'public': accessible to anyone
   * - 'unlisted': accessible via token-signed URL only
   * - 'private': guarded by session & authentication
   *
   * @default "public"
   */
  defaultAccess?: BlobAccessTier

  /**
   * Whether unauthenticated callers are allowed to generate presigned upload tickets. Defaults to
   * false (authentication required).
   *
   * @default false
   */
  allowAnonymousUploads?: boolean

  /** Cloudflare Image Resizing / optimization presets and settings. */
  images?: {
    /**
     * Enable Cloudflare Image Resizing (/cdn-cgi/image/...) on served URLs.
     *
     * @default true
     */
    resizing?: boolean

    /**
     * Named transformation presets.
     *
     * @example
     *   presets: {
     *   thumbnail: { width: 150, height: 150, format: "webp" },
     *   banner: { width: 1200, height: 400, quality: 85 }
     *   }
     */
    presets?: Record<string, StorageImagePreset>
  }

  /**
   * Automatically integrate `<FlareImg>` with Nuxt UI components (`<UAvatar>`, `<UCard>`, etc.) so
   * their `src` props resolve R2 storage keys without custom slots via
   * `#build/ui-image-component`.
   *
   * Set to `false` to opt out of automatic Nuxt UI image integration.
   *
   * @default true
   */
  ui?: boolean

  /**
   * Force-alias Nuxt UI's image slot (`#build/ui-image-component`) to `<FlareImg>` even when no
   * explicit `binding` or `cdnUrl` is configured.
   *
   * Ignored when `ui` is `false`.
   *
   * @default false
   */
  uiImage?: boolean
}

export type BlobOptions = StorageOptions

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

export interface ResumableUploadSession {
  uploadId: string
  key: string
  pathname: string
  chunkSize: number
  totalParts: number
  fileSize: number
  type: string
  access: BlobAccessTier
  expiresAt: number
}

export interface ResumableUploadOptions {
  filename?: string
  chunkSize?: number
  access?: BlobAccessTier
  customMetadata?: Record<string, string>
  onProgress?: (progress: number, uploadedBytes: number, totalBytes: number) => void
  onSuccess?: (result: any) => void
  onError?: (error: Error) => void
}

export interface UseResumableUploadReturn {
  upload: (file: File | Blob, options?: ResumableUploadOptions) => Promise<any>
  pause: () => void
  resume: () => Promise<any>
  abort: () => Promise<void>
  isUploading: any
  isPaused: any
  progress: any
  uploadedBytes: any
  totalBytes: any
  currentPart: any
  totalParts: any
  error: any
  reset: () => void
}
