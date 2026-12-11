export type ConsoleModuleKey = "console" | "comments" | "media" | "users" | "roles"

export interface ConsoleNavItem {
  /** Unique identifier for the nav item (used for overrides/deduping) */
  id: string
  /** Display label in the console sidebar */
  label: string
  /** Target route path (e.g. "/console/users") */
  to: string
  /** Optional icon name (e.g. "lucide:file-text") */
  icon?: string
  /** Required permission(s) to see this nav item */
  permission?: string | string[]
  /** Permission match mode when `permission` is an array */
  match?: "all" | "any"
  /** Optional module tag for grouping */
  module?: ConsoleModuleKey
  /** Sort order (lower appears first) */
  order?: number
  /** Optional badge text or count */
  badge?: string | number
}

export interface ConsolePageMeta {
  /** Page title inside the console */
  title?: string
  /** Required permission(s) in addition to `console:access` */
  permission?: string | string[]
  /** Permission match mode when `permission` is an array (default: "all") */
  match?: "all" | "any"
  /** Nuxt layout name (default: "console") */
  layout?: string | false
}

export interface ConsoleOptions {
  /**
   * Enable the website-injected `/console` staff workspace plumbing.
   *
   * @default true (when `console` option is provided as object)
   */
  enabled?: boolean
  /**
   * Base route prefix for the console workspace.
   *
   * @default "/console"
   */
  prefix?: string
  /**
   * Display title for the console workspace.
   *
   * @default "Console"
   */
  title?: string
  /**
   * Redirect path when an unauthenticated user visits a console route.
   *
   * @default "/login"
   */
  loginPath?: string
  /**
   * Redirect path when an authenticated user lacks console/page permissions.
   *
   * @default "/unauthorized"
   */
  unauthorizedPath?: string
  /** Additional or overridden console navigation items. */
  nav?: ConsoleNavItem[]
}
