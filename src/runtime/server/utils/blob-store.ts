/**
 * Shared in-memory Blob/R2 store for local development and preview mode. Attached to globalThis to
 * ensure cross-chunk persistence in Nitro/Vite.
 */

export interface DevMockBlobItem {
  key: string
  size: number
  contentType: string
  uploaded: string
  data?: Uint8Array
  access?: string
}

const GLOBAL_BLOB_KEY = "__flare_dev_mock_blob__"

export function getDevMockBlobStore(): Map<string, DevMockBlobItem> {
  const g = globalThis as any
  if (!g[GLOBAL_BLOB_KEY]) {
    g[GLOBAL_BLOB_KEY] = new Map<string, DevMockBlobItem>([
      [
        "uploads/avatar-usr_1.png",
        {
          key: "uploads/avatar-usr_1.png",
          size: 48320,
          contentType: "image/png",
          uploaded: new Date(Date.now() - 86400000 * 2).toISOString(),
          access: "public",
        },
      ],
      [
        "uploads/hero-image.webp",
        {
          key: "uploads/hero-image.webp",
          size: 129840,
          contentType: "image/webp",
          uploaded: new Date(Date.now() - 86400000 * 5).toISOString(),
          access: "public",
        },
      ],
      [
        "documents/report-q3.pdf",
        {
          key: "documents/report-q3.pdf",
          size: 512000,
          contentType: "application/pdf",
          uploaded: new Date(Date.now() - 86400000 * 10).toISOString(),
          access: "public",
        },
      ],
      [
        "exports/data-backup-2026.json",
        {
          key: "exports/data-backup-2026.json",
          size: 24576,
          contentType: "application/json",
          uploaded: new Date(Date.now() - 3600000).toISOString(),
          data: new TextEncoder().encode(
            JSON.stringify(
              {
                collections: ["posts", "authors"],
                exportedAt: new Date().toISOString(),
                stats: { totalArticles: 42, published: 38 },
              },
              null,
              2,
            ),
          ),
          access: "public",
        },
      ],
    ])
  }
  return g[GLOBAL_BLOB_KEY]
}
