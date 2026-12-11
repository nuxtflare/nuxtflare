import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { createImages, getImagesBinding, normalizeImageOutputFormat } from "../src/runtime/images"

describe("Cloudflare Images binding", () => {
  afterEach(() => {
    delete (globalThis as any).__env__
    delete (globalThis as any).__flare_env__
    delete process.env.FLARE_DEFAULT_IMAGES_BINDING
  })

  it("throws a helpful error when IMAGES binding is missing", () => {
    expect(() => getImagesBinding()).toThrow(/Cloudflare Images binding "IMAGES" was not found/)
  })

  it("normalizes shorthand output formats to MIME types", () => {
    expect(normalizeImageOutputFormat("webp")).toBe("image/webp")
    expect(normalizeImageOutputFormat("jpg")).toBe("image/jpeg")
    expect(normalizeImageOutputFormat("jpeg")).toBe("image/jpeg")
    expect(normalizeImageOutputFormat("png")).toBe("image/png")
    expect(normalizeImageOutputFormat("avif")).toBe("image/avif")
    expect(normalizeImageOutputFormat("image/png")).toBe("image/png")
    expect(normalizeImageOutputFormat()).toBe("image/webp")
  })

  it("transforms binary input through env.IMAGES pipeline and returns Response", async () => {
    const transformMock = vi.fn()
    const outputMock = vi.fn().mockResolvedValue({
      contentType: () => "image/webp",
      image: () => new ReadableStream(),
      response: () => new Response("webp-bytes", { headers: { "content-type": "image/webp" } }),
    })
    const pipeline = {
      transform: (...args: any[]) => {
        transformMock(...args)
        return pipeline
      },
      draw: () => pipeline,
      output: outputMock,
    }
    const infoMock = vi.fn().mockResolvedValue({
      format: "image/jpeg",
      width: 1200,
      height: 800,
      fileSize: 42000,
    })

    ;(globalThis as any).__env__ = {
      IMAGES: {
        info: infoMock,
        input: () => pipeline,
      },
    }

    const client = createImages()
    const bytes = new Uint8Array([1, 2, 3, 4])

    const info = await client.info(bytes)
    expect(info.width).toBe(1200)
    expect(infoMock).toHaveBeenCalledTimes(1)

    const res = await client.transform(bytes, {
      width: 400,
      height: 400,
      fit: "cover",
      format: "webp",
      quality: 85,
    })
    expect(transformMock).toHaveBeenCalledWith({ width: 400, height: 400, fit: "cover" })
    expect(outputMock).toHaveBeenCalledWith({ format: "image/webp", quality: 85 })
    expect(await res.text()).toBe("webp-bytes")
  })
})
