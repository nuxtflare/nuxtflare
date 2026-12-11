import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"
import { resolve } from "pathe"

import type { FlareOptions } from "../types"
import { applyD1Migrations } from "../utils/local-db"

export async function setupD1Migrate(
  options: FlareOptions,
  nuxt: Nuxt,
  _resolver: ReturnType<typeof createResolver>,
  _logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const isDrizzle = Boolean(options.db || options.d1)
  // Auto-migrate local Cloudflare D1 in development (production migrations run via CLI `nf db migrate`)
  if (nuxt.options.dev && isDrizzle) {
    const dbOption = typeof options.db === "object" ? options.db : {}
    const shouldAutoMigrate = (dbOption as any).autoMigrate !== false

    if (shouldAutoMigrate) {
      nuxt.hook("ready", () => {
        const configPath = resolve(nuxt.options.buildDir, "wrangler.json")
        applyD1Migrations(nuxt.options.rootDir, {
          wranglerConfigPath: configPath,
          remote: false,
          label: "Dev auto-check",
        })
      })
    }
  }
}
