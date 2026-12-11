import { useRuntimeConfig, navigateTo, useState, useRequestFetch } from "nuxt/app"
import { ref, computed, type ComputedRef, type Ref } from "vue"

import type { NuxtFlareUser, NuxtFlareSession, DeleteAccountOptions } from "../../types/auth"

/** Reactive Nuxt SSR-compatible session state backed by `/api/auth/session`. */
function useSessionState() {
  const state = useState<{
    data: any
    isPending: boolean
    error: any
    fetched: boolean
  }>("flare-auth-session", () => ({
    data: null,
    isPending: false,
    error: null,
    fetched: false,
  }))

  const refetch = async () => {
    state.value.isPending = true
    state.value.error = null
    try {
      const requestFetch = useRequestFetch()
      const res = await requestFetch<any>("/api/auth/session", { credentials: "include" }).catch(
        (err) => {
          state.value.error = err
          return null
        },
      )
      state.value.data = res?.user ? res : null
      state.value.fetched = true
    } finally {
      state.value.isPending = false
    }
  }

  return computed(() => ({
    data: state.value.data,
    isPending: state.value.isPending,
    error: state.value.error,
    refetch,
  }))
}

export interface UseUserSessionReturn {
  /** Whether the session has completed its initial hydration check. */
  ready: ComputedRef<boolean>
  /** Whether an authenticated user session is active. */
  loggedIn: ComputedRef<boolean>
  /** Current authenticated user object, or null if guest. */
  user: ComputedRef<NuxtFlareUser | null>
  /** Current active session details. */
  session: ComputedRef<NuxtFlareSession | null>
  /** Raw session data payload from NuxtFlare Auth. */
  data: ComputedRef<any>
  /** Whether a session refresh or background check is pending. */
  isPending: ComputedRef<boolean>
  /** Any error produced by session fetch. */
  error: ComputedRef<any>
  /** Re-evaluates and refetches the active session from the server. */
  refresh: () => Promise<void>
  /** Clears the current session by signing out. */
  clear: () => Promise<void>
}

/**
 * Headless user session composable providing reactive authentication state, user profiles, and
 * session checks.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { loggedIn, user, clear } = useUserSession()
 *   </script>
 *
 *   <template>
 *   <div v-if="loggedIn">Welcome, {{ user?.name }}! <button @click="clear">Sign Out</button></div>
 *   </template>
 *   ```
 */
export function useUserSession(): UseUserSessionReturn {
  const sessionResource = useSessionState()

  const clear = async () => {
    await $fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {})
    const s = useState<any>("flare-auth-session")
    if (s.value) s.value.data = null
  }

  const fetch = async () => {
    await (sessionResource.value as any)?.refetch?.()
  }

  return {
    ready: computed(() => !(sessionResource.value as any)?.isPending),
    loggedIn: computed(() => Boolean((sessionResource.value as any)?.data?.user)),
    user: computed(() => (sessionResource.value as any)?.data?.user || null),
    session: computed(() => (sessionResource.value as any)?.data?.session || null),
    data: computed(() => (sessionResource.value as any)?.data || null),
    isPending: computed(() => Boolean((sessionResource.value as any)?.isPending)),
    error: computed(() => (sessionResource.value as any)?.error || null),
    refresh: fetch,
    clear,
  }
}

export interface NuxtFlareDeviceSession {
  id: string
  clientType: string
  userAgent: string | null
  ipAddress: string | null
  lastActive: number
  expiresAt: number
  isCurrent: boolean
}

export interface SSOParams {
  domain?: string
  org?: string
  connectionId?: string
  redirect?: string
}

export interface UseAuthReturn {
  /** Whether an authenticated user is currently logged in. */
  loggedIn: ComputedRef<boolean>
  /** Typed current user object or null. */
  user: ComputedRef<NuxtFlareUser | null>
  /** Typed current session object or null. */
  session: ComputedRef<NuxtFlareSession | null>
  /** Whether authentication state has been hydrated and verified. */
  ready: ComputedRef<boolean>
  /** Re-validates active session state from the server. */
  refreshSession: () => Promise<void>
  /** Clears local authentication state. */
  clear: () => Promise<void>
  /**
   * Signs out from the session and navigates to target path (defaults to redirect.logout or
   * /login).
   */
  logout: (redirect?: string) => Promise<void>
  /** Logs out all device sessions for the current user and redirects. */
  logoutAllDevices: (redirect?: string) => Promise<void>
  /** Whether Multi-Factor Authentication is currently required to continue. */
  mfaRequired: ComputedRef<boolean>
  /** Whether Multi-Factor Authentication has been successfully verified. */
  mfaVerified: ComputedRef<boolean>
  /** Permanently deletes the current user account and cleans up all data. */
  deleteAccount: (options?: DeleteAccountOptions, redirect?: string) => Promise<void>
  /** Initiates Single Sign-On (SAML / OIDC) redirect. */
  loginWithSSO: (params: SSOParams) => void
  /** List of all active device sessions for this user. */
  sessions: Ref<NuxtFlareDeviceSession[]>
  /** Whether multi-device session retrieval is loading. */
  sessionsLoading: Ref<boolean>
  /** Fetches all active device sessions for the authenticated user. */
  fetchSessions: () => Promise<void>
  /** Revokes a specific device session by ID. */
  revokeSession: (sessionId: string) => Promise<void>
  /** Revokes all active device sessions except the current one. */
  revokeAllOthers: () => Promise<void>
}

/**
 * Headless primary authentication composable providing full user lifecycle management, multi-device
 * session management, enterprise MFA/SSO, and auth client methods.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { loggedIn, user, logout, sessions, fetchSessions } = useAuth()
 *   </script>
 *   ```
 */
export function useAuth(): UseAuthReturn {
  const { loggedIn, user, session, clear, refresh: refreshSession, ready } = useUserSession()
  const runtimeConfig = useRuntimeConfig()

  const typedUser = computed<NuxtFlareUser | null>(() => (user.value as NuxtFlareUser) || null)
  const typedSession = computed<NuxtFlareSession | null>(
    () => (session.value as NuxtFlareSession) || null,
  )

  const authConfig = (runtimeConfig.public as any)?.flare?.auth || {}
  const authPrefix = authConfig.prefix || "/api/auth"

  // Enterprise MFA state
  const mfaRequired = computed(() => Boolean(typedSession.value?.mfaRequired))
  const mfaVerified = computed(() => Boolean(typedSession.value?.mfaVerified))

  // Multi-device sessions list (lazy-loaded)
  const sessions = ref<NuxtFlareDeviceSession[]>([])
  const sessionsLoading = ref(false)

  const fetchSessions = async () => {
    if (!loggedIn.value) return
    sessionsLoading.value = true
    try {
      const data = (await $fetch(`${authPrefix}/sessions`, {
        credentials: "include",
      }).catch(() => [])) as NuxtFlareDeviceSession[]
      sessions.value = data || []
    } finally {
      sessionsLoading.value = false
    }
  }

  const revokeSession = async (sessionId: string) => {
    await $fetch(`${authPrefix}/sessions/${sessionId}`, {
      method: "DELETE",
      credentials: "include",
    })
    sessions.value = sessions.value.filter((s) => s.id !== sessionId)
  }

  const revokeAllOthers = async () => {
    await $fetch(`${authPrefix}/logout-others`, {
      method: "POST",
      credentials: "include",
    })
    sessions.value = sessions.value.filter((s) => s.isCurrent)
  }

  const logout = async (redirect?: string) => {
    await clear()
    const target = redirect || authConfig.redirect?.logout || "/login"
    if (target) {
      await navigateTo(target)
    }
  }

  const logoutAll = async (redirect?: string) => {
    await $fetch(`${authPrefix}/logout-all`, {
      method: "POST",
      credentials: "include",
    })
    sessions.value = []
    const target = redirect || authConfig.redirect?.logout || "/login"
    if (target) {
      await navigateTo(target)
    }
  }

  const deleteAccount = async (options: DeleteAccountOptions = {}, redirect?: string) => {
    await $fetch(`${authPrefix}/account`, {
      method: "DELETE",
      body: options,
      credentials: "include",
    })
    await clear()
    const target = redirect || "/"
    await navigateTo(target)
  }

  const loginWithSSO = (params: SSOParams) => {
    const qs = new URLSearchParams()
    if (params.domain) qs.set("domain", params.domain)
    if (params.org) qs.set("org", params.org)
    if (params.connectionId) qs.set("connectionId", params.connectionId)
    if (params.redirect) qs.set("redirect", params.redirect)

    const url = `${authPrefix}/sso/login?${qs.toString()}`
    if (typeof window !== "undefined") {
      window.location.href = url
    }
  }

  return {
    loggedIn,
    user: typedUser,
    session: typedSession,
    ready,
    refreshSession,
    clear,
    logout,
    logoutAllDevices: logoutAll,
    mfaRequired,
    mfaVerified,
    deleteAccount,
    loginWithSSO,
    sessions,
    sessionsLoading,
    fetchSessions,
    revokeSession,
    revokeAllOthers,
  }
}
