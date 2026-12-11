import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type {
  ImageInfoResult,
  ImageInputSource,
  ImageOutputFormat,
  ImageOutputOptions,
  ImagesBinding,
  ImagesTransformShortcutOptions,
  ImageTransformOptions,
  ImageTransformer,
  NuxtFlareImages,
} from "./types/images"
import type { CFEvent } from "./types/index"

export type * from "./types/images"

const FORMAT_MIME_MAP: Record<string, ImageOutputOptions["format"]> = {
  webp: "image/webp",
  "image/webp": "image/webp",
  avif: "image/avif",
  "image/avif": "image/avif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  "image/jpeg": "image/jpeg",
  png: "image/png",
  "image/png": "image/png",
  gif: "image/gif",
  "image/gif": "image/gif",
}

export function normalizeImageOutputFormat(
  format?: ImageOutputFormat,
): ImageOutputOptions["format"] {
  if (!format) return "image/webp"
  const normalized = FORMAT_MIME_MAP[String(format).toLowerCase()]
  return normalized || "image/webp"
}

function toImageStream(source: ImageInputSource): ReadableStream<Uint8Array> {
  if (source instanceof ReadableStream) {
    return source
  }
  if (typeof Response !== "undefined" && source instanceof Response) {
    if (!source.body) {
      throw new Error("[flare:images] Response body is empty.")
    }
    return source.body
  }
  if (typeof Blob !== "undefined" && source instanceof Blob) {
    return source.stream() as ReadableStream<Uint8Array>
  }
  if (source instanceof Uint8Array) {
    const bytes = source
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    })
  }
  if (source instanceof ArrayBuffer) {
    const bytes = new Uint8Array(source)
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    })
  }
  throw new Error("[flare:images] Unsupported image input source.")
}

/**
 * Returns the raw Cloudflare Images binding from the active environment.
 *
 * @param bindingName Optional Cloudflare Images binding name (defaults to `'IMAGES'`)
 * @param event Optional event context
 */
export function getImagesBinding(bindingName?: string, event?: CFEvent): ImagesBinding {
  const resolvedBinding = resolveRuntimeBinding("images", bindingName, "IMAGES")
  const env = getCloudflareEnv(event)
  const binding = env[resolvedBinding]

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare Images binding "${resolvedBinding}" was not found. ` +
        `Enable \`images: true\` in nuxt.config.ts or check your wrangler.json.`,
    )
  }

  return binding as ImagesBinding
}

/** Creates a typed Cloudflare Images client for a specific binding and optional event. */
export function createImages(bindingName?: string, event?: CFEvent): NuxtFlareImages {
  const resolvedBinding = resolveRuntimeBinding("images", bindingName, "IMAGES")
  const getBinding = () => getImagesBinding(resolvedBinding, event)

  return {
    raw: (bName?: string): ImagesBinding => getImagesBinding(bName || resolvedBinding, event),
    info: (source: ImageInputSource): Promise<ImageInfoResult> => {
      return getBinding().info(toImageStream(source))
    },
    input: (source: ImageInputSource): ImageTransformer => {
      return getBinding().input(toImageStream(source))
    },
    transform: async (
      source: ImageInputSource,
      options: ImagesTransformShortcutOptions = {},
    ): Promise<Response> => {
      const { format, quality, background, ...transformOpts } = options
      let pipeline = getBinding().input(toImageStream(source))
      const hasTransformOpts = Object.values(transformOpts).some((v) => v !== undefined)
      if (hasTransformOpts) {
        pipeline = pipeline.transform(transformOpts as ImageTransformOptions)
      }
      const output = await pipeline.output({
        format: normalizeImageOutputFormat(format),
        ...(quality !== undefined ? { quality } : {}),
        ...(background !== undefined ? { background } : {}),
      })
      return output.response()
    },
  }
}

/**
 * Access a typed Cloudflare Images client.
 *
 * @param bindingName Optional Images binding name (defaults to `'IMAGES'`)
 * @param event Optional event context
 */
export const useImages: (bindingName?: string, event?: CFEvent) => NuxtFlareImages = createImages

/** Auto-imported `images` instance for Cloudflare Images binding operations. */
export const images: NuxtFlareImages = new Proxy({} as NuxtFlareImages, {
  get(_target, prop) {
    if (prop === "raw") {
      return (bindingName?: string) => getImagesBinding(bindingName)
    }
    const instance = createImages()
    const val = (instance as unknown as Record<string | symbol, unknown>)[prop]
    if (typeof val === "function") {
      return val.bind(instance)
    }
    return val
  },
})
