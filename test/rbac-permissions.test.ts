import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

const roleStore = new Map<string, any>()
const userPermStore = new Map<string, any>()

function createMockD1() {
  return {
    prepare(sql: string) {
      let args: any[] = []
      const stmt = {
        bind(...b: any[]) {
          args = b
          return stmt
        },
        async all() {
          if (sql.includes('FROM "role"') || sql.includes("FROM role")) {
            return { results: Array.from(roleStore.values()) }
          }
          return { results: [] }
        },
        async first() {
          if (sql.includes('FROM "user_permission"') || sql.includes("FROM user_permission")) {
            return userPermStore.get(args[0]) ?? null
          }
          return null
        },
        async run() {
          if (sql.includes('INSERT INTO "role"') || sql.includes("INSERT INTO role")) {
            const [id, name, description, permissions_json, is_system] = args
            roleStore.set(id, { id, name, description, permissions_json, is_system })
          } else if (sql.includes('DELETE FROM "role"') || sql.includes("DELETE FROM role")) {
            roleStore.delete(args[0])
          } else if (
            sql.includes('INSERT INTO "user_permission"') ||
            sql.includes("INSERT INTO user_permission")
          ) {
            const [user_id, extra_roles_json, allow_json, deny_json] = args
            userPermStore.set(user_id, { user_id, extra_roles_json, allow_json, deny_json })
          }
          return { success: true }
        },
      }
      return stmt
    },
    async batch(stmts: any[]) {
      return stmts.map(() => ({ success: true }))
    },
  }
}

let mockAuth: any = null

vi.mock("nuxt/server", () => ({
  defineEventHandler: (fn: any) => fn,
  readBody: async (event: any) => event?._body ?? {},
  getQuery: (event: any) => event?._query ?? {},
  createError: (opts: any) => {
    const err = new Error(opts.message || opts.statusMessage || "Error") as any
    err.statusCode = opts.statusCode
    err.statusMessage = opts.statusMessage
    return err
  },
}))

vi.mock("../src/runtime/db", () => ({
  getD1Binding: () => createMockD1(),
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

import {
  deleteRole,
  evaluatePermission,
  hasPermission,
  invalidateRbacCache,
  listRoles,
  matchPermission,
  requirePermission,
  resolveUserPermissions,
  setUserPermissions,
  upsertRole,
} from "../src/runtime/server/utils/auth/rbac"

describe("Runtime RBAC & Per-User Permission Overrides", () => {
  beforeEach(() => {
    roleStore.clear()
    userPermStore.clear()
    invalidateRbacCache()
    mockAuth = null
  })

  it("matches exact, module wildcard, and global wildcard permissions", () => {
    expect(matchPermission(["*"], "users:manage")).toBe(true)
    expect(matchPermission(["comments:*"], "comments:moderate")).toBe(true)
    expect(matchPermission(["comments:*"], "media:upload")).toBe(false)
    expect(matchPermission(["users:manage"], "users:manage")).toBe(true)
  })

  it("keeps super immutable and always authorized", async () => {
    mockAuth = {
      user: { id: "u_super", email: "owner@acme.dev", role: "super" },
      hasScope: () => true,
    }

    expect(await hasPermission({} as any, "users:manage")).toBe(true)
    expect(await hasPermission({} as any, "roles:manage")).toBe(true)

    await expect(
      upsertRole({} as any, { id: "super", name: "Hacked", permissions: [] }),
    ).rejects.toMatchObject({ statusCode: 403 })

    await expect(deleteRole({} as any, "super")).rejects.toMatchObject({ statusCode: 403 })
  })

  it("supports runtime custom roles and built-in role overrides in D1", async () => {
    mockAuth = {
      user: { id: "u_super", email: "owner@acme.dev", role: "super" },
      hasScope: () => true,
    }

    await upsertRole({} as any, {
      id: "warehouse",
      name: "Warehouse Staff",
      permissions: ["console:access", "media:upload", "comments:read"],
    })

    // Override built-in moderator to restrict to comments:read
    await upsertRole({} as any, {
      id: "moderator",
      name: "Moderator",
      permissions: ["console:access", "comments:read"],
    })

    const roles = await listRoles({} as any)
    expect(roles.find((r) => r.id === "warehouse")?.permissions).toContain("media:upload")
    expect(roles.find((r) => r.id === "moderator")).toMatchObject({
      isSystem: true,
      isOverridden: true,
      permissions: ["console:access", "comments:read"],
    })

    // Deleting built-in override resets it to code defaults
    const resetRes = await deleteRole({} as any, "moderator")
    expect(resetRes.reset).toBe(true)
    const afterReset = await listRoles({} as any)
    expect(afterReset.find((r) => r.id === "moderator")?.permissions).toContain("comments:*")
  })

  it("enforces deny-first per-user overrides and multi-role grants", async () => {
    mockAuth = {
      user: { id: "u_super", email: "owner@acme.dev", role: "super" },
      hasScope: () => true,
    }

    // Give a developer user extra moderator role, allow media:delete, but explicitly deny comments:read
    await setUserPermissions({} as any, "u_staff_1", {
      extraRoles: ["moderator"],
      allow: ["media:delete"],
      deny: ["comments:read"],
    })

    const resolved = await resolveUserPermissions(
      { id: "u_staff_1", email: "staff@acme.dev", role: "developer" },
      {} as any,
    )

    expect(evaluatePermission(resolved, "console:access")).toBe(true)
    expect(evaluatePermission(resolved, "comments:moderate")).toBe(true) // from extraRoles: moderator
    expect(evaluatePermission(resolved, "media:delete")).toBe(true) // from allow
    expect(evaluatePermission(resolved, "comments:read")).toBe(false) // explicit deny wins!
  })

  it("prevents delegated roles:manage users from escalating privileges", async () => {
    // Give admin user delegated roles:manage
    userPermStore.set("u_admin_1", {
      user_id: "u_admin_1",
      extra_roles_json: "[]",
      allow_json: JSON.stringify(["roles:manage"]),
      deny_json: JSON.stringify(["users:manage"]),
    })

    mockAuth = {
      user: { id: "u_admin_1", email: "admin@acme.dev", role: "admin" },
      hasScope: () => true,
    }

    // Cannot grant * or roles:manage or users:manage (which they were denied)
    await expect(
      upsertRole({} as any, { id: "sneaky", name: "Sneaky", permissions: ["*"] }),
    ).rejects.toMatchObject({ statusCode: 403 })

    await expect(
      setUserPermissions({} as any, "u_other", { allow: ["users:manage"] }),
    ).rejects.toMatchObject({ statusCode: 403 })

    await expect(
      setUserPermissions({} as any, "u_other", { extraRoles: ["super"] }),
    ).rejects.toMatchObject({ statusCode: 403 })

    // Can grant permissions they hold (e.g. comments:moderate)
    const ok = await setUserPermissions({} as any, "u_other", { allow: ["comments:moderate"] })
    expect(ok.allow).toEqual(["comments:moderate"])
  })

  it("throws 401 when unauthenticated and 403 when missing permission", async () => {
    mockAuth = null
    await expect(requirePermission({} as any, "comments:read")).rejects.toMatchObject({
      statusCode: 401,
    })

    mockAuth = {
      user: { id: "u_plain", email: "user@acme.dev", role: "user" },
      hasScope: () => true,
    }
    await expect(requirePermission({} as any, "comments:read")).rejects.toMatchObject({
      statusCode: 403,
    })
  })
})
