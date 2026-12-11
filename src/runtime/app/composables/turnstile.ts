import { useRuntimeConfig } from "nuxt/app"
import { computed, type ComputedRef } from "vue"

export interface UseTurnstileReturn {
  /** Configured public Cloudflare Turnstile sitekey. */
  siteKey: ComputedRef<string>
}

/**
 * Headless Cloudflare Turnstile bot protection composable.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { siteKey } = useTurnstile()
 *   </script>
 *   ```
 */
export function useTurnstile(): UseTurnstileReturn {
  const runtimeConfig = useRuntimeConfig()
  const siteKey = computed<string>(() => {
    return (
      (runtimeConfig.public as any)?.turnstile?.siteKey ||
      (runtimeConfig.public as any)?.flare?.auth?.turnstile?.siteKey ||
      ""
    )
  })

  return {
    siteKey,
  }
}
