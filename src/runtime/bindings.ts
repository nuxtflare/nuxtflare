import type { CFEvent } from "./types"

/**
 * Returns the active Cloudflare environment bindings for the current context. Resolves across 7
 * execution tiers:
 *
 * 1. Event context: event.context.cloudflare.env (Nitro/H3, modern Nuxt RequestEvent)
 * 2. Event context: event.env (Hono, SvelteKit platform.env)
 * 3. Cached Cloudflare env from request plugin
 * 4. Nitro 3 event.req.runtime.cloudflare.env
 * 5. Dev proxy cache (**FLARE_DEV_ENV**)
 * 6. Cloudflare workerd globals (**env**, env)
 * 7. Process env fallback
 */
export function getCloudflareEnv(event?: CFEvent): Record<string, any> {
  const evt = event as any

  // 1. Standard event.context.cloudflare.env (Nitro, Nuxt 4+, H3)
  if (evt?.context?.cloudflare?.env) {
    return evt.context.cloudflare.env
  }

  // 2. Direct event.env or platform.env (Hono, SvelteKit)
  if (evt?.env) {
    return evt.env
  }
  if (evt?.platform?.env) {
    return evt.platform.env
  }

  // 3. Cached Cloudflare env from runtime request hook
  if ((globalThis as any).__flare_env__) {
    return (globalThis as any).__flare_env__
  }

  // 4. Nitro 3 event.req.runtime.cloudflare.env
  if (evt?.req?.runtime?.cloudflare?.env) {
    return evt.req.runtime.cloudflare.env
  }

  // 5. Dev proxy cache in worker thread
  if ((globalThis as any).__FLARE_DEV_ENV__) {
    return (globalThis as any).__FLARE_DEV_ENV__
  }

  // 6. Global workerd environments (guard against Node/Deno globalThis.env aliasing process.env)
  if ((globalThis as any).__env__) {
    return (globalThis as any).__env__
  }
  const procEnv = typeof process !== "undefined" ? process.env : undefined
  if ((globalThis as any).env && (globalThis as any).env !== procEnv) {
    return (globalThis as any).env
  }

  // 7. Fallback for Node.js / process.env bindings
  return procEnv || {}
}

/**
 * Manually set or override the active Cloudflare environment. Useful in custom middleware or
 * testing setups.
 */
export function setCloudflareEnv(env: Record<string, any>): void {
  ;(globalThis as any).__flare_env__ = env
}

/**
 * Resolves a runtime binding name with standard environment variable fallbacks.
 *
 * @param service Service name (e.g. "kv", "blob", "db", "analytics", etc.)
 * @param override Explicit binding override from the caller
 * @param defaultName Default binding name fallback
 */
export function resolveRuntimeBinding(
  service: string,
  override?: string,
  defaultName?: string,
): string {
  if (override) return override
  const lower = service.toLowerCase()
  const upper = service.toUpperCase()
  const baked = (globalThis as any).__flare_default_bindings__?.[lower]
  const procEnv = (globalThis as any).process?.env
  return (
    procEnv?.[`FLARE_DEFAULT_${upper}_BINDING`] ||
    procEnv?.[`FLARE_${upper}_BINDING`] ||
    procEnv?.[`${upper}_BINDING`] ||
    baked ||
    defaultName ||
    upper
  )
}
