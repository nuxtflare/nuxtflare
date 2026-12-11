import { afterEach, describe, expect, it } from "vite-plus/test"

import {
  getVersionMetadata,
  getVersionMetadataBinding,
  versionMetadata,
} from "../src/runtime/version-metadata"

describe("Cloudflare Version Metadata binding", () => {
  afterEach(() => {
    delete (globalThis as any).__env__
    delete (globalThis as any).__flare_env__
    delete process.env.FLARE_DEFAULT_VERSIONMETADATA_BINDING
  })

  it("reads id, tag, and timestamp from CF_VERSION_METADATA binding", () => {
    ;(globalThis as any).__env__ = {
      CF_VERSION_METADATA: {
        id: "ver-123",
        tag: "v0.6.4",
        timestamp: "2026-12-08T12:00:00Z",
      },
    }

    const meta = getVersionMetadata()
    expect(meta.id).toBe("ver-123")
    expect(meta.tag).toBe("v0.6.4")
    expect(meta.timestamp).toBe("2026-12-08T12:00:00Z")
    expect(versionMetadata.id).toBe("ver-123")
    expect(versionMetadata.tag).toBe("v0.6.4")
  })

  it("falls back to dev metadata in non-production when binding is absent", () => {
    const meta = getVersionMetadata()
    expect(meta.id).toBe("dev")
    expect(meta.tag).toBe("local")
  })

  it("throws a clear error on getVersionMetadataBinding when missing", () => {
    expect(() => getVersionMetadataBinding()).toThrow(
      /Cloudflare Version Metadata binding "CF_VERSION_METADATA" was not found/,
    )
  })
})
