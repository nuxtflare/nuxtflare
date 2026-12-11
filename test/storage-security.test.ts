import { describe, it, expect, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { serveStorageFile } from "../src/runtime/server/utils/storage"

describe("Storage Security & Access Boundaries", () => {
  it("rejects path traversal in serveStorageFile directly", async () => {
    const mockEvent = {
      context: {},
    } as any

    await expect(serveStorageFile(mockEvent, "user_1/../user_2/private.pdf")).rejects.toMatchObject(
      {
        statusCode: 400,
        message: "Invalid storage key",
      },
    )
  })
})
