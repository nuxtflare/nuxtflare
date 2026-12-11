import { afterEach, describe, expect, it } from "vite-plus/test"

import { resolveRuntimeBinding } from "../src/runtime/bindings"
import { setDefaultBinding } from "../src/utils/bindings"

describe("Baked default runtime bindings", () => {
  afterEach(() => {
    delete (globalThis as any).__flare_default_bindings__
    delete process.env.FLARE_DEFAULT_KV_BINDING
    delete process.env.FLARE_DEFAULT_BLOB_BINDING
  })

  it("setDefaultBinding writes both process.env and nuxt.options.runtimeConfig.flare.bindings", () => {
    const fakeNuxt: any = { options: {} }
    setDefaultBinding(fakeNuxt, "kv", "MY_CUSTOM_KV")

    expect(process.env.FLARE_DEFAULT_KV_BINDING).toBe("MY_CUSTOM_KV")
    expect(fakeNuxt.options.runtimeConfig.flare.bindings.kv).toBe("MY_CUSTOM_KV")
  })

  it("resolveRuntimeBinding falls back to __flare_default_bindings__ when process.env is absent", () => {
    delete process.env.FLARE_DEFAULT_KV_BINDING
    ;(globalThis as any).__flare_default_bindings__ = { kv: "BAKED_KV" }

    expect(resolveRuntimeBinding("kv")).toBe("BAKED_KV")
    expect(resolveRuntimeBinding("kv", "EXPLICIT_KV")).toBe("EXPLICIT_KV")
  })
})
