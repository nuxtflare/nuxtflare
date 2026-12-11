import { useRequestFetch, useState } from "nuxt/app"
import { computed, unref, type ComputedRef, type MaybeRef } from "vue"

export interface RbacMeState {
  authenticated: boolean
  userId: string | null
  primaryRole: string | null
  roles: string[]
  isSuper: boolean
  rolePermissions: string[]
  allow: string[]
  deny: string[]
  ready: boolean
}

function matchClientPermission(granted: ReadonlyArray<string>, required: string): boolean {
  if (!required) return false
  for (const g of granted) {
    if (g === "*") return true
    if (g === required) return true
    if (g.endsWith(":*") && required.startsWith(g.slice(0, -1))) return true
  }
  return false
}

/**
 * Reactive RBAC permissions composable for the current authenticated user. Backed by `GET
 * /__flare/rbac/me` with deny-first evaluation matching the server.
 */
export function usePermissions() {
  const state = useState<RbacMeState>("flare-rbac-me", () => ({
    authenticated: false,
    userId: null,
    primaryRole: null,
    roles: [],
    isSuper: false,
    rolePermissions: [],
    allow: [],
    deny: [],
    ready: false,
  }))

  async function refresh(): Promise<RbacMeState> {
    try {
      const fetcher = import.meta.server ? useRequestFetch() : $fetch
      const data = (await fetcher("/__flare/rbac/me")) as Omit<RbacMeState, "ready">
      state.value = {
        ...data,
        ready: true,
      }
    } catch {
      state.value = { ...state.value, ready: true }
    }
    return state.value
  }

  if (!state.value.ready && import.meta.client) {
    void refresh()
  }

  function can(permission: string): boolean {
    const s = state.value
    if (!s.authenticated) return false
    if (s.isSuper) return true
    if (matchClientPermission(s.deny, permission)) return false
    if (matchClientPermission(s.allow, permission)) return true
    return matchClientPermission(s.rolePermissions, permission)
  }

  return {
    state,
    ready: computed(() => state.value.ready),
    roles: computed(() => state.value.roles),
    isSuper: computed(() => state.value.isSuper),
    can,
    refresh,
  }
}

/**
 * Reactive boolean helper for checking a single permission in templates.
 *
 * @example
 *   ;```ts
 *   const canModerate = useCan("comments:moderate")
 *   ```
 */
export function useCan(permission: MaybeRef<string>): ComputedRef<boolean> {
  const { can } = usePermissions()
  return computed(() => can(unref(permission)))
}
