import { useRuntimeConfig } from "nuxt/app"
import { ref, type Ref } from "vue"

export interface ApiToken {
  id: string
  name: string
  scopes: string[]
  lastUsedAt: number | null
  expiresAt: number | null
  createdAt: number
}

export interface CreatedApiToken {
  id: string
  token: string
  name: string
  scopes: string[]
  expiresAt: number | null
  createdAt: number
}

export interface UseApiTokensReturn {
  /** Reactive list of developer API tokens. */
  tokens: Ref<ApiToken[]>
  /** Whether a token operation is in progress. */
  loading: Ref<boolean>
  /** Fetches all API tokens belonging to the current user or organization. */
  list: () => Promise<ApiToken[]>
  /** Creates a new API token with specified name and permission scopes. */
  create: (input: {
    name: string
    scopes?: string[]
    expiresInDays?: number
  }) => Promise<CreatedApiToken>
  /** Revokes an active API token by ID. */
  revoke: (tokenId: string) => Promise<{ success: boolean }>
}

/**
 * Headless API token management composable for developer settings and programmatic API access.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { tokens, loading, fetchTokens, createToken, revokeToken } = useApiTokens()
 *   </script>
 *   ```
 */
export function useApiTokens(): UseApiTokensReturn {
  const runtimeConfig = useRuntimeConfig()
  const authConfig = (runtimeConfig.public as any)?.flare?.auth || {}
  const authPrefix = authConfig.prefix || "/api/auth"

  const tokens = ref<ApiToken[]>([])
  const loading = ref(false)

  const fetchTokens = async () => {
    loading.value = true
    try {
      const data = (await $fetch(`${authPrefix}/tokens`, {
        credentials: "include",
      }).catch(() => [])) as ApiToken[]
      tokens.value = data || []
      return tokens.value
    } finally {
      loading.value = false
    }
  }

  const createToken = async (input: {
    name: string
    scopes?: string[]
    expiresInDays?: number
  }): Promise<{
    id: string
    token: string
    name: string
    scopes: string[]
    expiresAt: number | null
    createdAt: number
  }> => {
    loading.value = true
    try {
      const res = (await $fetch(`${authPrefix}/tokens/create`, {
        method: "POST",
        body: input,
        credentials: "include",
      })) as {
        id: string
        token: string
        name: string
        scopes: string[]
        expiresAt: number | null
        createdAt: number
      }

      // Add to local list (without the raw token)
      tokens.value.unshift({
        id: res.id,
        name: res.name,
        scopes: res.scopes,
        lastUsedAt: null,
        expiresAt: res.expiresAt,
        createdAt: res.createdAt,
      })

      return res
    } finally {
      loading.value = false
    }
  }

  const revokeToken = async (tokenId: string) => {
    loading.value = true
    try {
      const res = (await $fetch(`${authPrefix}/tokens/${tokenId}`, {
        method: "DELETE",
        credentials: "include",
      })) as { success: boolean }

      tokens.value = tokens.value.filter((t) => t.id !== tokenId)
      return res
    } finally {
      loading.value = false
    }
  }

  return {
    tokens,
    loading,
    list: fetchTokens,
    create: createToken,
    revoke: revokeToken,
  }
}
