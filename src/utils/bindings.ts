/**
 * Resolves a Cloudflare binding name with standard environment variable overrides.
 *
 * Precedence:
 *
 * 1. Explicit user override (from module options, e.g. `options.db.binding`)
 * 2. `process.env.FLARE_<SERVICE>_BINDING`
 * 3. `process.env.<SERVICE>_BINDING`
 * 4. Default fallback (e.g. "KV", "BLOB", "DB")
 *
 * @param service The canonical service key (e.g. "kv", "blob", "db", "cache", "ai", "vectorize",
 *   "queue", "analytics", "ratelimit", "hyperdrive", "browser")
 * @param override Explicit binding name override from options if provided
 * @param defaultName Default binding name to use if not overridden or set in env
 */
export function resolveBindingName(
  service: string,
  override?: string,
  defaultName?: string,
): string {
  if (override && typeof override === "string") {
    return override
  }

  const upper = service.toUpperCase()
  return (
    process.env[`FLARE_DEFAULT_${upper}_BINDING`] ||
    process.env[`FLARE_${upper}_BINDING`] ||
    process.env[`${upper}_BINDING`] ||
    defaultName ||
    upper
  )
}

/**
 * Persists a resolved primary binding name for both Node build/dev (`process.env`) and Cloudflare
 * Workers runtime (`nuxt.options.runtimeConfig.flare.bindings`).
 */
export function setDefaultBinding(nuxt: any, service: string, binding: string): void {
  const upper = service.toUpperCase()
  const lower = service.toLowerCase()
  process.env[`FLARE_DEFAULT_${upper}_BINDING`] = binding
  if (nuxt?.options) {
    const rc = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {})
    rc.flare = rc.flare || {}
    rc.flare.bindings = rc.flare.bindings || {}
    rc.flare.bindings[lower] = binding
  }
}
