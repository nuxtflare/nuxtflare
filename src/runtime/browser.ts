import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type { NuxtFlareBrowser, BrowserBinding } from "./types/browser"
import type { CFEvent } from "./types/index"

export type * from "./types/browser"

/**
 * Returns the raw Cloudflare Browser Rendering binding from the active environment.
 *
 * @param bindingName Optional Cloudflare Browser binding name (defaults to 'BROWSER')
 * @param event Optional event context
 */
export function getBrowserBinding(bindingName?: string, event?: CFEvent): BrowserBinding {
  const resolvedBinding = resolveRuntimeBinding("browser", bindingName, "BROWSER")
  const env = getCloudflareEnv(event)
  const binding = env[resolvedBinding]

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare Browser Rendering binding "${resolvedBinding}" was not found. ` +
        `Check your wrangler.json or FLARE_BROWSER_BINDING environment variable.`,
    )
  }

  return binding as BrowserBinding
}

async function loadPuppeteer(): Promise<any> {
  try {
    // Dynamic import with variable specifier prevents rollup/vite from statically analyzing and bundling @cloudflare/puppeteer
    const modName = "@cloudflare/puppeteer"
    // @ts-ignore - optional peer dependency
    const puppeteer = await import(/* @vite-ignore */ modName)
    return puppeteer.default || puppeteer
  } catch {
    return null
  }
}

/** Creates a typed Browser Rendering client for a specific binding and optional event. */
export function createBrowser(bindingName?: string, event?: CFEvent): NuxtFlareBrowser {
  const resolvedBinding = resolveRuntimeBinding("browser", bindingName, "BROWSER")

  const getB = () => getBrowserBinding(resolvedBinding, event)

  return {
    get binding() {
      return getB()
    },
    async launch(options?: Record<string, any>) {
      const client = await loadPuppeteer()
      if (!client) {
        throw new Error(
          `[flare] '@cloudflare/puppeteer' is required to launch browser sessions. ` +
            `Please install it with your package manager (e.g. 'pnpm add -D @cloudflare/puppeteer').`,
        )
      }
      return client.launch(getB(), options)
    },
    async connect(sessionId: string) {
      const client = await loadPuppeteer()
      if (!client) {
        throw new Error(
          `[flare] '@cloudflare/puppeteer' is required to connect to browser sessions. ` +
            `Please install it with your package manager (e.g. 'pnpm add -D @cloudflare/puppeteer').`,
        )
      }
      return client.connect(getB(), sessionId)
    },
    raw: (bName?: string): BrowserBinding => {
      return getBrowserBinding(bName || resolvedBinding, event)
    },
  }
}

/**
 * Access a typed Cloudflare Browser Rendering client.
 *
 * @param bindingName Optional Browser binding name (defaults to 'BROWSER')
 * @param event Optional event context
 */
export const useBrowser: (bindingName?: string, event?: CFEvent) => NuxtFlareBrowser = createBrowser

/** Auto-imported `browser` instance for Cloudflare Browser Rendering operations. */
export const browser: NuxtFlareBrowser = new Proxy({} as NuxtFlareBrowser, {
  get(_target, prop) {
    if (prop === "raw") {
      return (bindingName?: string) => getBrowserBinding(bindingName)
    }
    const instance = createBrowser()
    const val = (instance as any)[prop]
    if (typeof val === "function") {
      return val.bind(instance)
    }
    return val
  },
})

export {
  captureScreenshot,
  generatePdf,
  crawlPage,
  renderOgSocialCard,
  generateInvoicePdf,
} from "./server/utils/browser-utils"
export type {
  ImageFormat,
  ScreenshotOptions,
  ScreenshotResult,
  PdfOptions,
  PdfResult,
  CrawlOptions,
  CrawledPage,
  CrawlResult,
  OgSocialCardOptions,
  InvoiceItem,
  GenerateInvoiceOptions,
} from "./server/utils/browser-utils"
