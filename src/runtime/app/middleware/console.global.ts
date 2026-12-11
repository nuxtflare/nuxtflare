import { defineNuxtRouteMiddleware, navigateTo, useRuntimeConfig } from "nuxt/app"

import { useAuth } from "../composables/auth"
import { normalizeConsolePrefix, type ConsolePublicConfig } from "../composables/console"
import { usePermissions } from "../composables/rbac"

function isConsolePath(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

export default defineNuxtRouteMiddleware(async (to: any) => {
  const runtimeConfig = useRuntimeConfig()
  const consoleConfig = (runtimeConfig.public as any)?.flare?.console as
    | ConsolePublicConfig
    | undefined

  if (!consoleConfig?.enabled) return

  const prefix = normalizeConsolePrefix(consoleConfig.prefix)
  if (!isConsolePath(to.path, prefix)) return

  const { loggedIn } = useAuth()
  if (!loggedIn.value) {
    const loginPath = consoleConfig.loginPath || "/login"
    return navigateTo(`${loginPath}?redirect=${encodeURIComponent(to.fullPath)}`)
  }

  const { ready, can, refresh } = usePermissions()
  if (!ready.value) {
    await refresh()
  }

  const unauthorizedPath = consoleConfig.unauthorizedPath || "/unauthorized"

  if (!can("console:access")) {
    return navigateTo(unauthorizedPath)
  }

  const pageMeta = to.meta?.console as
    | { permission?: string | string[]; match?: "all" | "any" }
    | undefined

  if (pageMeta?.permission) {
    const required = Array.isArray(pageMeta.permission)
      ? pageMeta.permission
      : [pageMeta.permission]
    if (required.length > 0) {
      const allowed =
        pageMeta.match === "any" ? required.some((p) => can(p)) : required.every((p) => can(p))
      if (!allowed) {
        return navigateTo(unauthorizedPath)
      }
    }
  }
})
