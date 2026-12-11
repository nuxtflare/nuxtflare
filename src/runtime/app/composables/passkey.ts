import { useRuntimeConfig } from "nuxt/app"
import { ref, type Ref } from "vue"

import { useAuth } from "./auth"

export interface UsePasskeyReturn {
  /** Whether a WebAuthn ceremony is actively in progress. */
  loading: Ref<boolean>
  /** Error message from the last WebAuthn attempt or null. */
  error: Ref<string | null>
  /** Triggers WebAuthn credential creation ceremony on the device. */
  registerPasskey: () => Promise<unknown>
  /** Triggers WebAuthn assertion ceremony on the device to authenticate. */
  authenticatePasskey: () => Promise<unknown>
}

/**
 * Headless WebAuthn / Passkey authentication composable supporting FIDO2 biometric authentication.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { authenticatePasskey, registerPasskey, loading, error } = usePasskey()
 *   </script>
 *   ```
 */
export function usePasskey(): UsePasskeyReturn {
  const runtimeConfig = useRuntimeConfig()
  const authConfig = (runtimeConfig.public as any)?.flare?.auth || {}
  const authPrefix = authConfig.prefix || "/api/auth"
  const { refreshSession } = useAuth()

  const loading = ref(false)
  const error = ref<string | null>(null)

  const registerPasskey = async () => {
    if (typeof window === "undefined" || !window.PublicKeyCredential) {
      throw new Error("WebAuthn is not supported on this browser or device")
    }

    loading.value = true
    error.value = null
    try {
      const options: any = await $fetch(`${authPrefix}/webauthn/register/options`, {
        method: "POST",
        credentials: "include",
      })

      // Convert challenge from hex string to Uint8Array buffer
      const challengeBytes = new Uint8Array(
        options.challenge.match(/.{1,2}/g).map((byte: string) => parseInt(byte, 16)),
      )
      const userIdBytes = new TextEncoder().encode(options.user.id)

      const credential: any = await navigator.credentials.create({
        publicKey: {
          ...options,
          challenge: challengeBytes,
          user: {
            ...options.user,
            id: userIdBytes,
          },
        },
      })

      const res = await $fetch(`${authPrefix}/webauthn/register/verify`, {
        method: "POST",
        body: {
          id: credential.id,
          rawId: credential.id,
          type: credential.type,
          response: {
            clientDataJSON: credential.response.clientDataJSON,
            attestationObject: credential.response.attestationObject,
          },
        },
        credentials: "include",
      })

      return res
    } catch (err: any) {
      error.value = err.data?.message || err.message || "Failed to register passkey"
      throw err
    } finally {
      loading.value = false
    }
  }

  const authenticatePasskey = async () => {
    if (typeof window === "undefined" || !window.PublicKeyCredential) {
      throw new Error("WebAuthn is not supported on this browser or device")
    }

    loading.value = true
    error.value = null
    try {
      const options: any = await $fetch(`${authPrefix}/webauthn/login/options`, {
        method: "POST",
      })

      const challengeBytes = new Uint8Array(
        options.challenge.match(/.{1,2}/g).map((byte: string) => parseInt(byte, 16)),
      )

      const assertion: any = await navigator.credentials.get({
        publicKey: {
          challenge: challengeBytes,
          timeout: options.timeout || 60000,
          userVerification: options.userVerification || "required",
        },
      })

      const res = await $fetch(`${authPrefix}/webauthn/login/verify`, {
        method: "POST",
        body: {
          id: assertion.id,
          rawId: assertion.id,
          type: assertion.type,
          response: {
            clientDataJSON: assertion.response.clientDataJSON,
            authenticatorData: assertion.response.authenticatorData,
            signature: assertion.response.signature,
          },
        },
        credentials: "include",
      })

      await refreshSession()
      return res
    } catch (err: any) {
      error.value = err.data?.message || err.message || "Failed to authenticate with passkey"
      throw err
    } finally {
      loading.value = false
    }
  }

  return {
    loading,
    error,
    registerPasskey,
    authenticatePasskey,
  }
}
