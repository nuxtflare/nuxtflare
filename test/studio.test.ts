import { describe, expect, it, vi } from "vite-plus/test"

vi.mock("nuxt/app", () => ({
  useRuntimeConfig: () => ({ public: { flare: {} } }),
}))

import { setupStudio } from "../src/features/studio"
import { parseAspectRatio } from "../src/runtime/app/composables/studio"

describe("Studio helpers", () => {
  it("parses aspect ratio presets and strings accurately", () => {
    expect(parseAspectRatio(null)).toBeNull()
    expect(parseAspectRatio(undefined)).toBeNull()
    expect(parseAspectRatio("auto")).toBeNull()
    expect(parseAspectRatio("aspect-auto")).toBeNull()
    expect(parseAspectRatio("aspect-square")).toBe(1)
    expect(parseAspectRatio("1:1")).toBe(1)
    expect(parseAspectRatio("aspect-video")).toBeCloseTo(16 / 9)
    expect(parseAspectRatio("16:9")).toBeCloseTo(16 / 9)
    expect(parseAspectRatio("3/2")).toBeCloseTo(1.5)
    expect(parseAspectRatio(4 / 3)).toBeCloseTo(4 / 3)
    expect(parseAspectRatio("invalid")).toBeNull()
    expect(parseAspectRatio(-1)).toBeNull()
  })

  it("does not register studio when disabled", async () => {
    await setupStudio({ studio: false }, {} as any, { resolve: (p: string) => p } as any, {} as any)
    await setupStudio(
      { studio: { enabled: false } },
      {} as any,
      { resolve: (p: string) => p } as any,
      {} as any,
    )
  })
})
