import { useRuntimeConfig } from "nuxt/app"
import { ref, type Ref } from "vue"

export interface TwoFactorSetupResult {
  secret: string
  otpauthUrl: string
  backupCodes: string[]
}

export interface UseTwoFactorReturn {
  /** Whether a 2FA setup, verify, or disable request is loading. */
  loading: Ref<boolean>
  /** Error message from the last 2FA action or null. */
  error: Ref<string | null>
  /** Generates a new TOTP secret, QR code URI, and backup codes for enrollment. */
  setup: () => Promise<TwoFactorSetupResult>
  /** Confirms TOTP setup or verifies a code during two-factor challenge. */
  verify: (code: string, secret?: string) => Promise<unknown>
  /** Disables two-factor authentication after validating a TOTP code. */
  disable: (code: string) => Promise<unknown>
}

/**
 * Headless Two-Factor Authentication (TOTP / Authenticator App) composable.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { setup, verify, loading } = useTwoFactor()
 *   </script>
 *   ```
 */
export function useTwoFactor(): UseTwoFactorReturn {
  const runtimeConfig = useRuntimeConfig()
  const authConfig = (runtimeConfig.public as any)?.flare?.auth || {}
  const authPrefix = authConfig.prefix || "/api/auth"

  const loading = ref(false)
  const error = ref<string | null>(null)

  const setup = async (): Promise<TwoFactorSetupResult> => {
    loading.value = true
    error.value = null
    try {
      const res = (await $fetch(`${authPrefix}/2fa/setup`, {
        method: "POST",
        credentials: "include",
      })) as TwoFactorSetupResult
      return res
    } catch (err: any) {
      error.value = err.data?.message || err.message || "Failed to initiate 2FA setup"
      throw err
    } finally {
      loading.value = false
    }
  }

  const verify = async (code: string, secret?: string) => {
    loading.value = true
    error.value = null
    try {
      const res = await $fetch(`${authPrefix}/2fa/verify`, {
        method: "POST",
        body: { code, secret },
        credentials: "include",
      })
      return res
    } catch (err: any) {
      error.value = err.data?.message || err.message || "Failed to verify 2FA code"
      throw err
    } finally {
      loading.value = false
    }
  }

  const disable = async (code: string) => {
    loading.value = true
    error.value = null
    try {
      const res = await $fetch(`${authPrefix}/2fa/disable`, {
        method: "POST",
        body: { code },
        credentials: "include",
      })
      return res
    } catch (err: any) {
      error.value = err.data?.message || err.message || "Failed to disable 2FA"
      throw err
    } finally {
      loading.value = false
    }
  }

  return {
    loading,
    error,
    setup,
    verify,
    disable,
  }
}
