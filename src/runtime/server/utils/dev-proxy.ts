import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

let proxyPromise: Promise<any> | null = null

export async function getOrInitDevProxy(): Promise<any> {
  if (!proxyPromise) {
    let configPath = (process.env as any).FLARE_WRANGLER_CONFIG
    if (!configPath || !existsSync(configPath)) {
      const candidate = resolve(process.cwd(), ".nuxt/wrangler.json")
      if (existsSync(candidate)) {
        configPath = candidate
      }
    }

    const isRemote = Boolean((process.env as any).FLARE_CF_REMOTE)

    const persistPath =
      (process.env as any).FLARE_PERSIST_PATH || resolve(process.cwd(), ".wrangler/state/v3")

    if (!configPath || !existsSync(configPath)) {
      return null
    }

    try {
      let wranglerUrl = (process.env as any).FLARE_WRANGLER_ENTRY
      if (!wranglerUrl) {
        try {
          wranglerUrl = import.meta.resolve("wrangler", import.meta.url)
        } catch {}
      }
      const dynamicImport = new Function("specifier", "return import(specifier)")
      const wrangler = await dynamicImport(wranglerUrl || "wrangler")
      const getPlatformProxy = wrangler.getPlatformProxy || wrangler.default?.getPlatformProxy
      if (!getPlatformProxy) {
        console.warn("[flare] getPlatformProxy function not found in wrangler export")
        return null
      }

      const launch = (cfg: string) =>
        getPlatformProxy({
          configPath: cfg,
          persist: isRemote ? false : persistPath ? { path: persistPath } : true,
          remoteBindings: isRemote ? true : undefined,
        })

      proxyPromise = launch(configPath).catch(async (err: any) => {
        // Fallback for local development if remote proxy was triggered (e.g. AI or Hyperdrive without token)
        if (!isRemote) {
          try {
            const raw = JSON.parse(readFileSync(configPath, "utf-8"))
            let modified = false
            const cfToken = process.env.CLOUDFLARE_API_TOKEN || ""
            const hasRealToken = Boolean(cfToken && !cfToken.startsWith("dummy-dev-"))
            if (raw.ai && !hasRealToken) {
              delete raw.ai
              modified = true
            }
            if (raw.images && !hasRealToken) {
              delete raw.images
              modified = true
            }
            if (raw.browser && !hasRealToken) {
              delete raw.browser
              modified = true
            }
            if (raw.vectorize && !hasRealToken) {
              delete raw.vectorize
              modified = true
            }
            if (raw.durable_objects && !hasRealToken) {
              delete raw.durable_objects
              if (raw.migrations) delete raw.migrations
              modified = true
            }
            if (raw.hyperdrive && !raw.hyperdrive[0]?.localConnectionString) {
              delete raw.hyperdrive
              modified = true
            }

            if (modified) {
              const localCfgPath = resolve(configPath, "../wrangler.local.json")
              writeFileSync(localCfgPath, JSON.stringify(raw, null, 2), "utf-8")
              return await launch(localCfgPath)
            }
          } catch (retryErr) {
            console.warn("[flare] Fallback proxy launch failed:", retryErr)
          }
        }
        console.warn("[flare] Failed to initialize platform proxy:", err)
        return null
      })
    } catch (err: unknown) {
      console.warn("[flare] Failed to import wrangler:", err)
      return null
    }
  }
  return proxyPromise
}
