export type ImageOutputFormat =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/avif"
  | "image/gif"
  | "jpeg"
  | "jpg"
  | "png"
  | "webp"
  | "avif"
  | "gif"

export type ImageFitMode = "scale-down" | "contain" | "cover" | "crop" | "pad"

export type ImageGravity =
  | "auto"
  | "left"
  | "right"
  | "top"
  | "bottom"
  | "center"
  | "face"
  | { x: number; y: number }

export interface ImageTransformOptions {
  width?: number
  height?: number
  fit?: ImageFitMode
  gravity?: ImageGravity
  quality?: number
  rotate?: 0 | 90 | 180 | 270
  blur?: number
  sharpen?: number
  brightness?: number
  contrast?: number
  saturation?: number
  background?: string
  anim?: boolean
  trim?: { top?: number; right?: number; bottom?: number; left?: number }
  [key: string]: unknown
}

export interface ImageDrawOptions {
  opacity?: number
  repeat?: boolean | "x" | "y"
  top?: number
  left?: number
  bottom?: number
  right?: number
  fit?: ImageFitMode
  width?: number
  height?: number
}

export interface ImageOutputOptions {
  format: "image/jpeg" | "image/png" | "image/webp" | "image/avif" | "image/gif"
  quality?: number
  background?: string
}

export interface ImageTransformResult {
  image(): ReadableStream<Uint8Array>
  response(): Response
  contentType(): string
}

export interface ImageTransformer {
  transform(options: ImageTransformOptions): ImageTransformer
  draw(
    image: ReadableStream<Uint8Array> | ImageTransformer,
    options?: ImageDrawOptions,
  ): ImageTransformer
  output(options: ImageOutputOptions): Promise<ImageTransformResult>
}

export interface ImageInfoResult {
  format: string
  fileSize?: number
  width?: number
  height?: number
}

/** Raw Cloudflare Images binding interface (`env.IMAGES`). */
export interface ImagesBinding {
  info(stream: ReadableStream<Uint8Array>): Promise<ImageInfoResult>
  input(stream: ReadableStream<Uint8Array>): ImageTransformer
}

export type ImageInputSource =
  | ReadableStream<Uint8Array>
  | ArrayBuffer
  | Uint8Array
  | Blob
  | Response

export interface ImagesTransformShortcutOptions extends ImageTransformOptions {
  format?: ImageOutputFormat
}

export interface NuxtFlareImages {
  /** Access the raw underlying Cloudflare Images binding (`env.IMAGES`). */
  raw(bindingName?: string): ImagesBinding
  /** Inspect image dimensions, file size, and format using Cloudflare Images. */
  info(source: ImageInputSource): Promise<ImageInfoResult>
  /** Create a chainable Cloudflare Images transformer from a stream or binary input. */
  input(source: ImageInputSource): ImageTransformer
  /** Transform an image in one call and return an HTTP `Response` ready to return from a handler. */
  transform(source: ImageInputSource, options?: ImagesTransformShortcutOptions): Promise<Response>
}

export interface ImagesOptions {
  /** Cloudflare Images binding name (default: `"IMAGES"`). */
  binding?: string
}
