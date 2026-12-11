import { addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { resolveBindingName } from "../utils/bindings"

export async function setupBrowser(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (options.browser) {
    process.env.FLARE_DEFAULT_BROWSER_BINDING = resolveBindingName("browser")
  }

  // 15. Cloudflare Browser Rendering Auto-Imports
  if (options.browser) {
    const browserRuntime = resolver.resolve("./runtime/browser")
    addServerImports([
      {
        name: "browser",
        from: browserRuntime,
      },
      {
        name: "useBrowser",
        from: browserRuntime,
      },
      {
        name: "getBrowserBinding",
        from: browserRuntime,
      },
      {
        name: "captureScreenshot",
        from: browserRuntime,
      },
      {
        name: "generatePdf",
        from: browserRuntime,
      },
      {
        name: "crawlPage",
        from: browserRuntime,
      },
      {
        name: "renderOgSocialCard",
        from: browserRuntime,
      },
      {
        name: "generateInvoicePdf",
        from: browserRuntime,
      },
    ])
  }
}
