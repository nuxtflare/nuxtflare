export type StudioTool =
  | "crop"
  | "rotate"
  | "apply"
  | "cancel"
  | "reset"
  | "download"
  | "upload"
  | "none"
export type CropShape = "rect" | "round"

export interface StudioCropResult {
  /** X offset in original image pixels */
  x: number
  /** Y offset in original image pixels */
  y: number
  /** Width of the cropped region in original image pixels */
  width: number
  /** Height of the cropped region in original image pixels */
  height: number
  /** Cropped image as a Base64 data URL */
  dataUrl: string
  /** Final output width after scaling */
  outWidth?: number
  /** Final output height after scaling */
  outHeight?: number
}

export interface StudioAspectPreset {
  label: string
  /**
   * Aspect ratio value (width / height). Supports literals: 'aspect-square', 'aspect-video',
   * 'aspect-auto' Or custom ratios: '3/2', '16:9', '1' Or raw numbers. `null` means free crop.
   */
  value: "aspect-square" | "aspect-video" | "aspect-auto" | (string & {}) | number | null
}

export interface StudioCropConfig {
  aspect?: "aspect-square" | "aspect-video" | "aspect-auto" | (string & {}) | number | null
  presets?: StudioAspectPreset[]
  shape?: CropShape
  fixed?: boolean
  naked?: boolean
  size?: number
  width?: number
  height?: number
  /** Output format, defaults to 'image/webp' or 'image/png' for round */
  format?: "image/jpeg" | "image/png" | "image/webp" | (string & {})
  /** Output quality for jpeg/webp between 0 and 1 */
  quality?: number
}

export interface StudioZoomConfig {
  /** Min zoom scale. Default is auto (fits crop) */
  min?: number
  /** Max zoom scale. Default is 10 */
  max?: number
  /** Sensitivity of mouse wheel. Default is 0.05 */
  step?: number
}

export interface StudioToolbarConfig {
  show?: boolean
  items?: StudioTool[]
}

export interface StudioExportConfig {
  formats?: ("image/jpeg" | "image/png" | "image/webp" | (string & {}))[]
  defaultFormat?: string
  quality?: number
}

export interface StudioImageOptions {
  /**
   * Enable image studio components (<FlareDropZone>, <FlareImgCropper>, <FlareImgStudio>). Default:
   * true
   */
  enabled?: boolean
  /** Default export format. Default: 'image/webp' */
  defaultFormat?: "image/jpeg" | "image/png" | "image/webp"
  /** Default export quality (0-1). Default: 0.9 */
  quality?: number
  /** Maximum file size in bytes (e.g. 5 * 1024 * 1024). */
  maxFileSize?: number
}

export interface StudioOptions {
  /** Enable or disable NuxtFlare Studio tools. Default: true when studio is configured */
  enabled?: boolean
  /** Image upload, cropper, and studio tools. Default: true */
  image?: boolean | StudioImageOptions
  /** Reserved for future video studio tools */
  video?: boolean
  /** Reserved for future audio studio tools */
  audio?: boolean
  /** Reserved for future PDF studio tools */
  pdf?: boolean
}
