import { useRuntimeConfig } from "nuxt/app"
import { computed, type ComputedRef } from "vue"

import type { ConsoleNavItem, ConsolePageMeta } from "../../../types/console"
import { usePermissions } from "./rbac"

export interface ConsolePublicConfig {
  enabled: boolean
  prefix: string
  title: string
  loginPath: string
  unauthorizedPath: string
  nav?: ConsoleNavItem[]
  features?: {
    comments?: boolean
    blob?: boolean
    auth?: boolean
  }
}

export function normalizeConsolePrefix(prefix?: string): string {
  const raw = (prefix || "/console").trim()
  if (!raw || raw === "/") return "/console"
  const withLeading = raw.startsWith("/") ? raw : `/${raw}`
  return withLeading.replace(/\/+$/, "")
}

/** Builds the default module-scoped navigation items for enabled NuxtFlare features. */
export function buildDefaultConsoleNav(
  prefix = "/console",
  features: NonNullable<ConsolePublicConfig["features"]> = {},
): ConsoleNavItem[] {
  const base = normalizeConsolePrefix(prefix)
  const items: ConsoleNavItem[] = [
    {
      id: "overview",
      label: "Overview",
      to: base,
      icon: "lucide:layout-dashboard",
      permission: "console:access",
      module: "console",
      order: 10,
    },
  ]

  if (features.comments) {
    items.push({
      id: "comments",
      label: "Comments",
      to: `${base}/comments`,
      icon: "lucide:message-square",
      permission: "comments:read",
      module: "comments",
      order: 40,
    })
  }

  if (features.blob) {
    items.push({
      id: "media",
      label: "Media",
      to: `${base}/media`,
      icon: "lucide:image",
      permission: "media:upload",
      module: "media",
      order: 50,
    })
  }

  if (features.auth) {
    items.push(
      {
        id: "users",
        label: "Users",
        to: `${base}/users`,
        icon: "lucide:users",
        permission: "users:read",
        module: "users",
        order: 60,
      },
      {
        id: "roles",
        label: "Roles & Permissions",
        to: `${base}/roles`,
        icon: "lucide:shield",
        permission: "roles:manage",
        module: "roles",
        order: 70,
      },
    )
  }

  return items
}

/** Merges default and custom nav items (by `id`), filters by `can()`, and sorts by `order`. */
export function resolveConsoleNav(
  defaults: ConsoleNavItem[],
  custom: ConsoleNavItem[] = [],
  can: (permission: string) => boolean,
): ConsoleNavItem[] {
  const byId = new Map<string, ConsoleNavItem>()
  for (const item of defaults) {
    byId.set(item.id, item)
  }
  for (const item of custom) {
    const existing = byId.get(item.id)
    byId.set(item.id, existing ? { ...existing, ...item } : item)
  }

  return Array.from(byId.values())
    .filter((item) => {
      if (!item.permission) return can("console:access")
      const list = Array.isArray(item.permission) ? item.permission : [item.permission]
      if (list.length === 0) return can("console:access")
      return item.match === "any" ? list.some((p) => can(p)) : list.every((p) => can(p))
    })
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
}

function getConsoleConfig(): ConsolePublicConfig {
  const config = useRuntimeConfig()
  const raw = (config.public as any)?.flare?.console as ConsolePublicConfig | undefined
  return {
    enabled: Boolean(raw?.enabled),
    prefix: normalizeConsolePrefix(raw?.prefix),
    title: raw?.title || "Console",
    loginPath: raw?.loginPath || "/login",
    unauthorizedPath: raw?.unauthorizedPath || "/unauthorized",
    nav: raw?.nav || [],
    features: raw?.features || {},
  }
}

/** Reactive permission-filtered console navigation items. */
export function useConsoleNav(): ComputedRef<ConsoleNavItem[]> {
  const cfg = getConsoleConfig()
  const { can } = usePermissions()
  return computed(() => {
    if (!cfg.enabled) return []
    const defaults = buildDefaultConsoleNav(cfg.prefix, cfg.features)
    return resolveConsoleNav(defaults, cfg.nav, can)
  })
}

/** Composable for `/console/*` pages and layouts: exposes config, RBAC state, and filtered nav. */
export function useConsole() {
  const cfg = getConsoleConfig()
  const permissions = usePermissions()
  const nav = useConsoleNav()

  const hasAccess = computed(() => cfg.enabled && permissions.can("console:access"))

  return {
    enabled: cfg.enabled,
    prefix: cfg.prefix,
    title: cfg.title,
    loginPath: cfg.loginPath,
    unauthorizedPath: cfg.unauthorizedPath,
    hasAccess,
    nav,
    ready: permissions.ready,
    roles: permissions.roles,
    isSuper: permissions.isSuper,
    can: permissions.can,
    refresh: permissions.refresh,
    permissions,
  }
}

/**
 * Normalizes console page metadata & required permissions for a `/console/*` page. Note:
 * `definePageMeta` is a Nuxt compile-time macro and must be called directly in `<script setup>`;
 * pass `{ layout: "console", console: { permission, match } }` to `definePageMeta` in real pages.
 */
export function defineConsolePage(meta: ConsolePageMeta = {}): ConsolePageMeta {
  return {
    layout: meta.layout === undefined ? "console" : meta.layout,
    match: meta.match ?? "all",
    permission: meta.permission,
    title: meta.title,
  }
}
