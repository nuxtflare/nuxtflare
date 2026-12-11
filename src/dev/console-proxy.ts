import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"

import type { Nuxt } from "@nuxt/schema"
import { resolve } from "pathe"

import type { FlareOptions } from "../types"
import { buildDevWranglerConfig } from "./wrangler"

let consoleProxyPromise: Promise<Record<string, unknown>> | null = null

async function resolveWranglerModule(rootDir: string): Promise<any> {
  const reqs = [
    (() => {
      try {
        return createRequire(resolve(rootDir, "package.json"))
      } catch {
        return null
      }
    })(),
    (() => {
      try {
        return createRequire(import.meta.url)
      } catch {
        return null
      }
    })(),
  ].filter(Boolean) as NodeRequire[]

  for (const req of reqs) {
    try {
      const mod = req("wrangler")
      if (mod?.getPlatformProxy || mod?.default?.getPlatformProxy) {
        return mod
      }
    } catch {}
  }

  if (process.env.FLARE_WRANGLER_ENTRY) {
    const entry = process.env.FLARE_WRANGLER_ENTRY
    const specifier =
      entry.startsWith("file://") || (!entry.includes(":\\") && !entry.startsWith("/"))
        ? entry
        : pathToFileURL(entry).href
    try {
      const mod = await import(/* @vite-ignore */ specifier)
      if (mod?.getPlatformProxy || mod?.default?.getPlatformProxy) {
        return mod
      }
    } catch {}
  }

  return import("wrangler")
}

export function resetConsoleDevEnv(): void {
  consoleProxyPromise = null
  delete (globalThis as Record<string, unknown>).__FLARE_DEV_ENV__
}

export async function getConsoleDevEnv(
  nuxt: Nuxt,
  options: FlareOptions,
): Promise<{ env: Record<string, unknown>; error?: string }> {
  const cached = (globalThis as Record<string, unknown>).__FLARE_DEV_ENV__ as
    | Record<string, unknown>
    | undefined
  if (cached && Object.keys(cached).length > 0) {
    return { env: cached }
  }

  if (!consoleProxyPromise) {
    consoleProxyPromise = (async () => {
      const configPath = resolve(nuxt.options.buildDir, "wrangler.json")
      if (!existsSync(configPath)) {
        const cfg = await buildDevWranglerConfig(nuxt as any, options as any)
        mkdirSync(nuxt.options.buildDir, { recursive: true })
        writeFileSync(configPath, JSON.stringify(cfg, null, 2), "utf-8")
      }

      const persistPath = resolve(nuxt.options.rootDir, ".wrangler/state/v3")
      const isRemote = Boolean(options.remote || process.env.FLARE_CF_REMOTE)
      const wrangler = await resolveWranglerModule(nuxt.options.rootDir)
      const getPlatformProxy = wrangler.getPlatformProxy || wrangler.default?.getPlatformProxy
      if (!getPlatformProxy) {
        throw new Error("getPlatformProxy not found in wrangler module.")
      }

      const proxy = await getPlatformProxy({
        configPath,
        persist: isRemote ? false : { path: persistPath },
        remoteBindings: isRemote ? true : undefined,
      })
      const env = (proxy?.env || {}) as Record<string, unknown>
      ;(globalThis as Record<string, unknown>).__FLARE_DEV_ENV__ = env
      return env
    })().catch((err) => {
      consoleProxyPromise = null
      throw err
    })
  }

  try {
    const env = await consoleProxyPromise
    return { env }
  } catch (err: unknown) {
    return {
      env: {},
      error: err instanceof Error ? err.message : "Failed to initialize Wrangler platform proxy",
    }
  }
}
