import type { CFEvent } from "./index"

export type BlobAccessTier = "public" | "unlisted" | "private"

export interface R2HttpMetadata {
  contentType?: string
  contentLanguage?: string
  contentDisposition?: string
  contentEncoding?: string
  cacheControl?: string
  cacheExpiry?: Date
}

export interface R2Object {
  key: string
  version: string
  size: number
  etag: string
  httpEtag: string
  uploaded: Date
  httpMetadata?: R2HttpMetadata
  customMetadata?: Record<string, string>
  writeHttpMetadata(headers: Headers): void
}

export interface R2ObjectBody extends R2Object {
  body: ReadableStream
  bodyUsed: boolean
  arrayBuffer(): Promise<ArrayBuffer>
  text(): Promise<string>
  json<T = unknown>(): Promise<T>
  blob(): Promise<Blob>
}

export interface R2Objects {
  objects: R2Object[]
  truncated: boolean
  cursor?: string
  delimitedPrefixes: string[]
}

export type BlobObject = R2Object & {
  pathname: string
  size: number
  contentType?: string
}

export type BlobListResult = R2Objects & {
  blobs: BlobObject[]
}

export interface R2ListOptions {
  limit?: number
  prefix?: string
  cursor?: string
  delimiter?: string
  include?: ("httpMetadata" | "customMetadata")[]
}

export interface R2PutOptions {
  httpMetadata?: R2HttpMetadata | Headers
  customMetadata?: Record<string, string>
  sha1?: ArrayBuffer | string
  sha256?: ArrayBuffer | string
  md5?: ArrayBuffer | string
}

export interface R2Bucket {
  head(key: string): Promise<R2Object | null>
  get(key: string, options?: { onlyIf?: Headers }): Promise<R2ObjectBody | null>
  put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null,
    options?: R2PutOptions,
  ): Promise<R2Object>
  delete(keys: string | string[]): Promise<void>
  list(options?: R2ListOptions): Promise<R2Objects>
}

export interface BlobPutOptions {
  contentType?: string
  customMetadata?: Record<string, string>
  httpMetadata?: R2HttpMetadata
  addRandomSuffix?: boolean
  prefix?: string
}

export interface BlobCopyOptions {
  contentType?: string
  customMetadata?: Record<string, string>
  httpMetadata?: R2HttpMetadata
}

export interface BlobServeOptions {
  cacheControl?: string
  contentDisposition?: string
}

export type BlobSize =
  | "100KB"
  | "250KB"
  | "500KB"
  | "1MB"
  | "2MB"
  | "5MB"
  | "10MB"
  | "25MB"
  | "50MB"
  | "100MB"
  | "250MB"
  | "500MB"
  | "1GB"
  | "2GB"
  | "5GB"
  | (string & {})
  | number

export interface BlobEnsureOptions {
  maxSize?: BlobSize
  types?: string[] | string
}

export interface BlobHandleUploadOptions {
  formKey?: string
  multiple?: boolean
  pathname?: string | ((file: File) => string)
  prefix?: string
  ensure?: BlobEnsureOptions
  customMetadata?: Record<string, string>
  put?: {
    prefix?: string
    addRandomSuffix?: boolean
    customMetadata?: Record<string, string>
  }
}

export interface R2UploadedPart {
  partNumber: number
  etag: string
}

export interface R2MultipartUpload {
  key: string
  uploadId: string
  uploadPart(
    partNumber: number,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | Uint8Array,
  ): Promise<R2UploadedPart>
  abort(): Promise<void>
  complete(uploadedParts: R2UploadedPart[]): Promise<R2Object>
}

export interface NuxtFlareBlob {
  put(
    pathname: string,
    data: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | Uint8Array,
    options?: BlobPutOptions,
  ): Promise<R2Object & { pathname: string; contentType?: string }>
  get(pathname: string): Promise<R2ObjectBody | null>
  text(pathname: string): Promise<string | null>
  json<T = unknown>(pathname: string): Promise<T | null>
  arrayBuffer(pathname: string): Promise<ArrayBuffer | null>
  has(pathname: string): Promise<boolean>
  head(pathname: string): Promise<R2Object | null>
  delete(pathname: string | string[]): Promise<void>
  list(options?: R2ListOptions): Promise<BlobListResult>
  /**
   * Duplicates an object in R2 without downloading and re-uploading through the client. Preserves
   * existing metadata unless overridden.
   */
  copy(
    sourceKey: string,
    destinationKey: string,
    options?: BlobCopyOptions,
  ): Promise<R2Object & { pathname: string; contentType?: string }>
  /** Returns the public or API URL for accessing this blob item. */
  url(pathname: string): string
  /** Switches to a different R2 bucket binding. */
  bucket(bindingName: string): NuxtFlareBlob
  serve(event: CFEvent, pathname: string, options?: BlobServeOptions): Promise<Response>
  handleUpload(
    event: CFEvent,
    options?: BlobHandleUploadOptions,
  ): Promise<
    (R2Object & { pathname: string; contentType?: string }) &
      Array<R2Object & { pathname: string; contentType?: string }>
  >
  createMultipartUpload(pathname: string, options?: R2PutOptions): Promise<R2MultipartUpload>
  resumeMultipartUpload(pathname: string, uploadId: string): R2MultipartUpload
  /**
   * Generates a true R2 presigned URL for direct client-to-R2 uploads. The client PUTs directly to
   * R2's CDN endpoint — no data passes through the Worker. Supports files up to 5 TB (vs the Worker
   * 100 MB proxy limit).
   *
   * @param pathname Object key / path in R2
   * @param options.expiresIn Duration string ("15 minutes", "1h") or seconds (default: 900)
   * @param options.contentType MIME type to enforce on the presigned PUT
   */
  createUploadUrl(
    pathname: string,
    options?: {
      expiresIn?: string | number
      contentType?: string
    },
  ): Promise<{ url: string; key: string; expiresAt: number }>
  raw(bindingName?: string): R2Bucket
}

/** Alias type for NuxtFlareBlob matching Void Cloud (`void/storage`) nomenclature. */
export type NuxtFlareStorage = NuxtFlareBlob
export type StorageObject = BlobObject
export type StorageListResult = BlobListResult
export type StoragePutOptions = BlobPutOptions
export type StorageCopyOptions = BlobCopyOptions
export type StorageServeOptions = BlobServeOptions
