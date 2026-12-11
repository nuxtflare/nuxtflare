/**
 * In-memory storage for active R2 multipart upload sessions. Supports local development preview and
 * mock testing across Vite/Nitro reloads.
 */

import type { BlobAccessTier, ResumableUploadSession } from "../../../types"

export interface DevMultipartPart {
  partNumber: number
  etag: string
  size: number
  data: Uint8Array
  uploadedAt: number
}

export interface DevMultipartUploadSession extends ResumableUploadSession {
  parts: Map<number, DevMultipartPart>
  customMetadata?: Record<string, string>
}

const GLOBAL_MULTIPART_KEY = "__flare_dev_mock_multipart_uploads__"

export function getDevMultipartStore(): Map<string, DevMultipartUploadSession> {
  const g = globalThis as any
  if (!g[GLOBAL_MULTIPART_KEY]) {
    g[GLOBAL_MULTIPART_KEY] = new Map<string, DevMultipartUploadSession>()
  }
  return g[GLOBAL_MULTIPART_KEY]
}

export function createDevMultipartSession(data: {
  uploadId: string
  key: string
  fileSize: number
  chunkSize: number
  totalParts: number
  type: string
  access: BlobAccessTier
  expiresAt: number
  customMetadata?: Record<string, string>
}): DevMultipartUploadSession {
  const store = getDevMultipartStore()
  const session: DevMultipartUploadSession = {
    ...data,
    pathname: data.key,
    parts: new Map<number, DevMultipartPart>(),
  }
  store.set(data.uploadId, session)
  return session
}

export function getDevMultipartSession(uploadId: string): DevMultipartUploadSession | undefined {
  return getDevMultipartStore().get(uploadId)
}

export function deleteDevMultipartSession(uploadId: string): boolean {
  return getDevMultipartStore().delete(uploadId)
}
