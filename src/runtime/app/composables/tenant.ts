/**
 * @file Composables/tenant.ts Client-side multi-tenancy and custom domains composable. Provides
 *   reactive access to the active tenant and domain management functions.
 */

import { ref, computed, readonly, type Ref, type ComputedRef } from "vue"

import type { TenantRecord, CustomDomainRecord } from "../../../types"

export interface UseTenantReturn {
  /** Whether a tenant or domain request is in flight. */
  loading: Readonly<Ref<boolean>>
  /** Most recent error encountered during tenant operations. */
  error: Readonly<Ref<Error | null>>
  /** Resolved active tenant record. */
  tenant: Readonly<Ref<TenantRecord | null>>
  /** List of registered custom domains for the tenant. */
  domains: Readonly<Ref<CustomDomainRecord[]>>
  /** Whether the current request is served from a custom domain. */
  isCustomDomain: ComputedRef<boolean>
  /** Fetches the current tenant resolved from the incoming host/header. */
  fetchCurrentTenant: () => Promise<TenantRecord | null>
  /** List custom domains registered for the current (or specified) tenant. */
  fetchDomains: (targetTenant?: string) => Promise<CustomDomainRecord[]>
  /** Register a new custom domain for the tenant via Cloudflare for SaaS. */
  addDomain: (domain: string, targetTenant?: string) => Promise<CustomDomainRecord | null>
  /** Trigger re-verification of custom domain DNS / SSL status. */
  verifyDomain: (domain: string, targetTenant?: string) => Promise<CustomDomainRecord | null>
  /** Remove a custom domain from Cloudflare and edge cache. */
  removeDomain: (domain: string, targetTenant?: string) => Promise<boolean>
}

/**
 * Headless multi-tenancy and Cloudflare for SaaS custom domains composable.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { tenant, domains, addDomain, isCustomDomain } = useTenant()
 *   </script>
 *   ```
 *
 * @param basePath - API prefix for tenant endpoints (default: '/api/tenants')
 */
export function useTenant(basePath = "/api/tenants"): UseTenantReturn {
  const loading = ref(false)
  const error = ref<Error | null>(null)
  const tenant = ref<TenantRecord | null>(null)
  const domains = ref<CustomDomainRecord[]>([])

  const isCustomDomain = computed(() => Boolean(tenant.value?.customDomain))

  const fetchJson = async <T>(url: string, options: RequestInit = {}): Promise<T> => {
    if (typeof (globalThis as any).$fetch === "function") {
      return (globalThis as any).$fetch(url, options)
    }
    const res = await fetch(url, options)
    if (!res.ok) {
      throw new Error(`Tenant request failed: ${res.status} ${res.statusText}`)
    }
    return res.json()
  }

  /** Fetch the current tenant resolved from the incoming host/header. */
  async function fetchCurrentTenant(): Promise<TenantRecord | null> {
    loading.value = true
    error.value = null
    try {
      const res = await fetchJson<{ tenant: TenantRecord | null }>(`${basePath}/current`)
      tenant.value = res.tenant || null
    } catch (e: any) {
      error.value = e
    } finally {
      loading.value = false
    }
    return tenant.value
  }

  /** List custom domains registered for the current (or specified) tenant. */
  async function fetchDomains(targetTenant?: string): Promise<CustomDomainRecord[]> {
    const t = targetTenant || tenant.value?.slug || tenant.value?.id
    if (!t) return []

    loading.value = true
    error.value = null
    try {
      const res = await fetchJson<{ domains: CustomDomainRecord[] }>(`${basePath}/${t}/domains`)
      domains.value = res.domains || []
    } catch (e: any) {
      error.value = e
    } finally {
      loading.value = false
    }
    return domains.value
  }

  /** Register a new custom domain for the tenant via Cloudflare for SaaS. */
  async function addDomain(
    domain: string,
    targetTenant?: string,
  ): Promise<CustomDomainRecord | null> {
    const t = targetTenant || tenant.value?.slug || tenant.value?.id
    if (!t) throw new Error("No active tenant selected.")

    loading.value = true
    error.value = null
    try {
      const res = await fetchJson<{ domain: CustomDomainRecord }>(`${basePath}/${t}/domains`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain }),
      })
      if (res.domain) {
        domains.value = [res.domain, ...domains.value.filter((d) => d.domain !== domain)]
      }
      return res.domain
    } catch (e: any) {
      error.value = e
      throw e
    } finally {
      loading.value = false
    }
  }

  /** Trigger re-verification of custom domain DNS / SSL status. */
  async function verifyDomain(
    domain: string,
    targetTenant?: string,
  ): Promise<CustomDomainRecord | null> {
    const t = targetTenant || tenant.value?.slug || tenant.value?.id
    if (!t) throw new Error("No active tenant selected.")

    loading.value = true
    error.value = null
    try {
      const res = await fetchJson<{ domain: CustomDomainRecord }>(
        `${basePath}/${t}/domains/${encodeURIComponent(domain)}/verify`,
        { method: "POST" },
      )
      if (res.domain) {
        domains.value = domains.value.map((d) => (d.domain === domain ? res.domain : d))
      }
      return res.domain
    } catch (e: any) {
      error.value = e
      throw e
    } finally {
      loading.value = false
    }
  }

  /** Remove a custom domain from Cloudflare and edge cache. */
  async function removeDomain(domain: string, targetTenant?: string): Promise<boolean> {
    const t = targetTenant || tenant.value?.slug || tenant.value?.id
    if (!t) throw new Error("No active tenant selected.")

    loading.value = true
    error.value = null
    try {
      await fetchJson<{ success: boolean }>(
        `${basePath}/${t}/domains/${encodeURIComponent(domain)}`,
        { method: "DELETE" },
      )
      domains.value = domains.value.filter((d) => d.domain !== domain)
      return true
    } catch (e: any) {
      error.value = e
      throw e
    } finally {
      loading.value = false
    }
  }

  return {
    loading: readonly(loading),
    error: readonly(error),
    tenant: readonly(tenant),
    domains: readonly(domains) as unknown as Readonly<Ref<CustomDomainRecord[]>>,
    isCustomDomain,
    fetchCurrentTenant,
    fetchDomains,
    addDomain,
    verifyDomain,
    removeDomain,
  }
}
