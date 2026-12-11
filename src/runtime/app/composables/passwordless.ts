import { useRuntimeConfig } from "nuxt/app"
import { ref, type Ref } from "vue"

import { useAuth } from "./auth"

export interface UsePasswordlessReturn {
  /** Whether an OTP or magic link network request is in flight. */
  loading: Ref<boolean>
  /** Error message from the last request or null. */
  error: Ref<string | null>
  /** Sends a one-time password code to the target email. */
  sendOtp: (email: string) => Promise<unknown>
  /** Verifies an OTP code and establishes an authenticated session. */
  verifyOtp: (email: string, code: string) => Promise<unknown>
  /** Sends a passwordless magic login link to the target email. */
  sendMagicLink: (email: string) => Promise<unknown>
}

/**
 * Headless passwordless authentication composable supporting Email OTP codes and Magic Links.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { sendOtp, verifyOtp, loading, error } = usePasswordless()
 *   </script>
 *   ```
 */
export function usePasswordless(): UsePasswordlessReturn {
  const runtimeConfig = useRuntimeConfig()
  const authConfig = (runtimeConfig.public as any)?.flare?.auth || {}
  const authPrefix = authConfig.prefix || "/api/auth"
  const { refreshSession } = useAuth()

  const loading = ref(false)
  const error = ref<string | null>(null)

  const sendOtp = async (email: string) => {
    loading.value = true
    error.value = null
    try {
      const res = await $fetch(`${authPrefix}/otp/send`, {
        method: "POST",
        body: { email },
      })
      return res
    } catch (err: any) {
      error.value = err.data?.message || err.message || "Failed to send OTP code"
      throw err
    } finally {
      loading.value = false
    }
  }

  const verifyOtp = async (email: string, code: string) => {
    loading.value = true
    error.value = null
    try {
      const res = await $fetch(`${authPrefix}/otp/verify`, {
        method: "POST",
        body: { email, code },
        credentials: "include",
      })
      await refreshSession()
      return res
    } catch (err: any) {
      error.value = err.data?.message || err.message || "Failed to verify OTP code"
      throw err
    } finally {
      loading.value = false
    }
  }

  const sendMagicLink = async (email: string) => {
    loading.value = true
    error.value = null
    try {
      const res = await $fetch(`${authPrefix}/magic-link/send`, {
        method: "POST",
        body: { email },
      })
      return res
    } catch (err: any) {
      error.value = err.data?.message || err.message || "Failed to send magic link"
      throw err
    } finally {
      loading.value = false
    }
  }

  return {
    loading,
    error,
    sendOtp,
    verifyOtp,
    sendMagicLink,
  }
}
