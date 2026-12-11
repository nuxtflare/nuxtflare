/** Raw Cloudflare Worker Version Metadata binding (`env.CF_VERSION_METADATA`). */
export interface VersionMetadataBinding {
  /** Unique identifier of the deployed Worker version. */
  readonly id: string
  /** Optional version tag assigned during deployment. */
  readonly tag: string
  /** ISO 8601 timestamp when the version was uploaded/deployed. */
  readonly timestamp?: string
}

export interface VersionMetadataOptions {
  /** Cloudflare Version Metadata binding name (default: `"CF_VERSION_METADATA"`). */
  binding?: string
}
