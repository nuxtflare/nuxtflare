import { useRuntimeConfig } from "nuxt/app"
import { computed, type ComputedRef } from "vue"

import type { NuxtFlareUser, NuxtFlareSession } from "../../types/auth"
import { useUserSession } from "./auth"

export interface UseImpersonationReturn {
  /** Whether the current session is an active impersonation session. */
  isImpersonating: ComputedRef<boolean>
  /** The administrator who initiated the impersonation. */
  impersonator: ComputedRef<NuxtFlareUser | null>
  /** The target user currently being impersonated. */
  impersonatedUser: ComputedRef<NuxtFlareUser | null>
  /** Initiates impersonation of a target user by ID (requires admin privileges). */
  impersonateUser: (userId: string) => Promise<{ success: boolean; user: NuxtFlareUser }>
  /** Ends the active impersonation session and restores the admin's original identity. */
  stopImpersonating: () => Promise<{ success: boolean; user: NuxtFlareUser }>
}

/**
 * Headless admin impersonation composable for testing and user support.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { isImpersonating, impersonatedUser, stopImpersonating } = useImpersonation()
 *   </script>
 *   ```
 */
export function useImpersonation(): UseImpersonationReturn {
  const { session, refresh: refreshSession } = useUserSession()
  const runtimeConfig = useRuntimeConfig()
  const authConfig = (runtimeConfig.public as any)?.flare?.auth || {}
  const authPrefix = authConfig.prefix || "/api/auth"

  const isImpersonating = computed(() => {
    const s = session.value as NuxtFlareSession | null
    return Boolean(s?.impersonator)
  })

  const impersonator = computed<NuxtFlareUser | null>(() => {
    const s = session.value as NuxtFlareSession | null
    return (s?.impersonator as NuxtFlareUser) || null
  })

  const impersonatedUser = computed<NuxtFlareUser | null>(() => {
    if (!isImpersonating.value) return null
    const s = session.value as NuxtFlareSession | null
    return (s?.user as NuxtFlareUser) || null
  })

  const impersonateUser = async (userId: string) => {
    const res = (await $fetch(`${authPrefix}/impersonate/start`, {
      method: "POST",
      body: { userId },
      credentials: "include",
    })) as { success: boolean; user: NuxtFlareUser }
    await refreshSession()
    return res
  }

  const stopImpersonating = async () => {
    const res = (await $fetch(`${authPrefix}/impersonate/stop`, {
      method: "POST",
      credentials: "include",
    })) as { success: boolean; user: NuxtFlareUser }
    await refreshSession()
    return res
  }

  return {
    isImpersonating,
    impersonator,
    impersonatedUser,
    impersonateUser,
    stopImpersonating,
  }
}
