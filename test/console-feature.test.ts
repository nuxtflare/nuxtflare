import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

let mockAuth: any = null

const mockAddImports = vi.fn()
const mockAddServerImports = vi.fn()
const mockAddRouteMiddleware = vi.fn()

vi.mock("@nuxt/kit", () => ({
  addImports: (...args: any[]) => mockAddImports(...args),
  addServerImports: (...args: any[]) => mockAddServerImports(...args),
  addRouteMiddleware: (...args: any[]) => mockAddRouteMiddleware(...args),
}))

vi.mock("nuxt/server", () => ({
  createError: (opts: any) => {
    const err = new Error(opts.message || opts.statusMessage || "Error") as any
    err.statusCode = opts.statusCode
    err.statusMessage = opts.statusMessage
    return err
  },
}))

vi.mock("nuxt/app", () => ({
  useRuntimeConfig: () => ({ public: { flare: { console: { enabled: false } } } }),
  useRequestFetch: () => async () => ({}),
  useState: (_key: string, init: () => any) => ({ value: init() }),
}))

vi.mock("../src/runtime/index", () => ({
  getD1Binding: () => null,
}))

vi.mock("../src/runtime/server/utils/table-names", () => ({
  resolveTableName: (name: string) => `"${name}"`,
}))

vi.mock("../src/runtime/server/utils/auth", () => ({
  getRoleFromEnv: (_event: any, email: string) => (email === "owner@acme.dev" ? "super" : "user"),
}))

vi.mock("../src/runtime/server/utils/context", () => ({
  getAuthContext: async () => mockAuth,
}))

import { setupConsole } from "../src/features/console"
import {
  buildDefaultConsoleNav,
  defineConsolePage,
  normalizeConsolePrefix,
  resolveConsoleNav,
} from "../src/runtime/app/composables/console"
import { invalidateRbacCache } from "../src/runtime/server/utils/auth/rbac"
import {
  hasConsoleAccess,
  requireConsoleAccess,
  requireConsolePermission,
} from "../src/runtime/server/utils/console"

function asUser(role: string, email = "staff@acme.dev", scopes?: string[]) {
  return {
    user: { id: `u_${role}`, email, role },
    hasScope: (perm: string) => {
      if (!scopes) return true
      return scopes.includes("*") || scopes.includes(perm)
    },
  }
}

describe("console server utils & composables", () => {
  beforeEach(() => {
    mockAuth = null
    invalidateRbacCache()
    mockAddImports.mockClear()
    mockAddServerImports.mockClear()
    mockAddRouteMiddleware.mockClear()
  })

  it("requireConsoleAccess throws 401 when unauthenticated and 403 for plain user", async () => {
    await expect(requireConsoleAccess({} as any)).rejects.toMatchObject({ statusCode: 401 })
    expect(await hasConsoleAccess({} as any)).toBe(false)

    mockAuth = asUser("user")
    await expect(requireConsoleAccess({} as any)).rejects.toMatchObject({ statusCode: 403 })
    expect(await hasConsoleAccess({} as any)).toBe(false)

    mockAuth = asUser("moderator")
    const resolved = await requireConsoleAccess({} as any)
    expect(resolved.roles).toContain("moderator")
    expect(await hasConsoleAccess({} as any)).toBe(true)
  })

  it("requireConsolePermission enforces single, all, and any modes + API token scope", async () => {
    mockAuth = asUser("moderator")
    await expect(requireConsolePermission({} as any, "comments:moderate")).resolves.toMatchObject({
      primaryRole: "moderator",
    })
    await expect(requireConsolePermission({} as any, "users:manage")).rejects.toMatchObject({
      statusCode: 403,
    })

    // "all" mode fails if any permission missing
    await expect(
      requireConsolePermission({} as any, ["comments:read", "users:manage"], "all"),
    ).rejects.toMatchObject({ statusCode: 403 })

    // "any" mode succeeds if at least one permission is held
    await expect(
      requireConsolePermission({} as any, ["users:manage", "comments:moderate"], "any"),
    ).resolves.toMatchObject({ primaryRole: "moderator" })

    // API token missing scope is rejected even for super
    mockAuth = asUser("super", "owner@acme.dev", ["console:access", "comments:read"])
    await expect(requireConsolePermission({} as any, "users:manage")).rejects.toMatchObject({
      statusCode: 403,
    })
  })

  it("normalizeConsolePrefix & buildDefaultConsoleNav gate by enabled features", () => {
    expect(normalizeConsolePrefix("staff/")).toBe("/staff")
    expect(normalizeConsolePrefix("/")).toBe("/console")

    const nav = buildDefaultConsoleNav("/staff", {
      comments: true,
      blob: false,
      auth: true,
    })

    const ids = nav.map((n) => n.id)
    expect(ids).toEqual(["overview", "comments", "users", "roles"])
    expect(nav.find((n) => n.id === "comments")?.to).toBe("/staff/comments")
  })

  it("resolveConsoleNav filters by permission, merges overrides, and sorts by order", () => {
    const defaults = buildDefaultConsoleNav("/console", {
      comments: true,
      blob: true,
      auth: true,
    })

    const canModerator = (perm: string) =>
      ["console:access", "comments:read", "comments:moderate", "media:upload"].includes(perm)

    const resolved = resolveConsoleNav(
      defaults,
      [
        { id: "comments", label: "Moderation", to: "/console/comments", order: 5 },
        {
          id: "reports",
          label: "Reports",
          to: "/console/reports",
          permission: "users:manage",
          order: 15,
        },
      ],
      canModerator,
    )

    expect(resolved.map((i) => i.id)).toEqual(["comments", "overview", "media"])
    expect(resolved[0].label).toBe("Moderation")
  })

  it("defineConsolePage normalizes meta with defaults", () => {
    const meta = defineConsolePage({ title: "Orders", permission: "store:orders.manage" })
    expect(meta).toEqual({
      layout: "console",
      match: "all",
      permission: "store:orders.manage",
      title: "Orders",
    })
  })

  it("setupConsole configures runtimeConfig.public.flare.console and warns if auth is disabled", async () => {
    const nuxt: any = { options: { runtimeConfig: {} } }
    const resolver: any = { resolve: (p: string) => p }
    const logger: any = { warn: vi.fn() }

    await setupConsole({ console: false } as any, nuxt, resolver, logger)
    expect(nuxt.options.runtimeConfig.public.flare.console).toEqual({ enabled: false })
    expect(mockAddImports).toHaveBeenCalledTimes(1)
    expect(mockAddServerImports).toHaveBeenCalledTimes(1)
    expect(mockAddRouteMiddleware).not.toHaveBeenCalled()

    await setupConsole(
      { console: { prefix: "/desk", title: "Staff Desk" }, comments: true, auth: false } as any,
      nuxt,
      resolver,
      logger,
    )
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(mockAddRouteMiddleware).toHaveBeenCalledTimes(1)
    expect(nuxt.options.runtimeConfig.public.flare.console).toMatchObject({
      enabled: true,
      prefix: "/desk",
      title: "Staff Desk",
      features: { comments: true, auth: false },
    })
  })
})
