import { useRuntimeConfig } from "nuxt/app"
import { ref, computed, type ComputedRef, type Ref } from "vue"

import type { NuxtFlareOrganization, NuxtFlareMember, NuxtFlareSession } from "../../types/auth"
import { useUserSession } from "./auth"

export type NuxtFlareUserOrg = NuxtFlareOrganization & { role: string; memberId: string }

export interface OrganizationMember extends NuxtFlareMember {
  email?: string
  name?: string
  avatarUrl?: string
}

export interface UseOrganizationReturn {
  /** Currently active organization for the current session. */
  organization: ComputedRef<NuxtFlareOrganization | null>
  /** List of all organizations the current user belongs to. */
  organizations: Ref<NuxtFlareUserOrg[]>
  /** Role of the current user in the active organization. */
  currentRole: ComputedRef<string | null>
  /** Members of the currently active organization. */
  members: Ref<OrganizationMember[]>
  /** Whether an organization request is in flight. */
  loading: Ref<boolean>
  /** Fetches all organizations for the authenticated user. */
  refresh: () => Promise<NuxtFlareUserOrg[]>
  /** Creates a new organization with the current user as owner. */
  create: (input: {
    name: string
    slug?: string
    logoUrl?: string | null
  }) => Promise<{ organization: NuxtFlareOrganization; member: NuxtFlareMember }>
  /** Switches the active organization context for the session. */
  switch: (
    organizationId: string,
  ) => Promise<{ success: boolean; organization: NuxtFlareOrganization; role: string }>
  /** Sends an invitation to join the organization. */
  invite: (input: {
    email: string
    role?: string
    organizationId?: string
  }) => Promise<{ invitationId: string; token: string; expiresAt: number; inviteUrl: string }>
  /** Removes a member from the organization. */
  remove: (memberId: string, organizationId?: string) => Promise<{ success: boolean }>
  /** Lists all members of the specified or active organization. */
  listMembers: (organizationId?: string) => Promise<OrganizationMember[]>
  /** Accepts an invitation token to join an organization. */
  join: (token: string) => Promise<{ success: boolean; organizationId: string; role: string }>
}

/**
 * Headless multi-tenant organization / team management composable.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { organization, organizations, switch: switchOrg, create } = useOrganization()
 *   </script>
 *   ```
 */
export function useOrganization(): UseOrganizationReturn {
  const { session, refresh: refreshSession } = useUserSession()
  const runtimeConfig = useRuntimeConfig()
  const authConfig = (runtimeConfig.public as any)?.flare?.auth || {}
  const authPrefix = authConfig.prefix || "/api/auth"

  const organizations = ref<NuxtFlareUserOrg[]>([])
  const members = ref<
    Array<NuxtFlareMember & { email?: string; name?: string; avatarUrl?: string }>
  >([])
  const loading = ref(false)

  const organization = computed<NuxtFlareOrganization | null>(() => {
    const s = session.value as NuxtFlareSession | null
    return s?.currentOrganization || null
  })

  const currentRole = computed<string | null>(() => {
    const s = session.value as NuxtFlareSession | null
    return s?.currentRole || null
  })

  const refresh = async () => {
    loading.value = true
    try {
      const data = (await $fetch(`${authPrefix}/organization/list`, {
        credentials: "include",
      }).catch(() => [])) as NuxtFlareUserOrg[]
      organizations.value = data || []
      return organizations.value
    } finally {
      loading.value = false
    }
  }

  const createOrganization = async (input: {
    name: string
    slug?: string
    logoUrl?: string | null
  }) => {
    loading.value = true
    try {
      const res = (await $fetch(`${authPrefix}/organization/create`, {
        method: "POST",
        body: input,
        credentials: "include",
      })) as { organization: NuxtFlareOrganization; member: NuxtFlareMember }

      await refreshSession()
      await refresh()
      return res
    } finally {
      loading.value = false
    }
  }

  const switchOrganization = async (organizationId: string) => {
    loading.value = true
    try {
      const res = (await $fetch(`${authPrefix}/organization/switch`, {
        method: "POST",
        body: { organizationId },
        credentials: "include",
      })) as { success: boolean; organization: NuxtFlareOrganization; role: string }

      await refreshSession()
      return res
    } finally {
      loading.value = false
    }
  }

  const inviteMember = async (input: { email: string; role?: string; organizationId?: string }) => {
    const targetOrgId = input.organizationId || organization.value?.id
    if (!targetOrgId) {
      throw new Error("No active organization selected")
    }

    return (await $fetch(`${authPrefix}/organization/invite`, {
      method: "POST",
      body: {
        organizationId: targetOrgId,
        email: input.email,
        role: input.role || "member",
      },
      credentials: "include",
    })) as { invitationId: string; token: string; expiresAt: number; inviteUrl: string }
  }

  const removeMember = async (memberId: string, organizationId?: string) => {
    const targetOrgId = organizationId || organization.value?.id
    if (!targetOrgId) {
      throw new Error("No active organization selected")
    }

    const res = (await $fetch(
      `${authPrefix}/organization/members/${memberId}?organizationId=${targetOrgId}`,
      {
        method: "DELETE",
        credentials: "include",
      },
    )) as { success: boolean }

    members.value = members.value.filter((m) => m.id !== memberId)
    await refreshSession()
    return res
  }

  const fetchMembers = async (organizationId?: string) => {
    const targetOrgId = organizationId || organization.value?.id
    if (!targetOrgId) return []

    loading.value = true
    try {
      const data = (await $fetch(
        `${authPrefix}/organization/members?organizationId=${targetOrgId}`,
        {
          credentials: "include",
        },
      ).catch(() => [])) as Array<
        NuxtFlareMember & { email?: string; name?: string; avatarUrl?: string }
      >
      members.value = data || []
      return members.value
    } finally {
      loading.value = false
    }
  }

  const joinOrganization = async (token: string) => {
    loading.value = true
    try {
      const res = (await $fetch(`${authPrefix}/organization/join`, {
        method: "POST",
        body: { token },
        credentials: "include",
      })) as { success: boolean; organizationId: string; role: string }

      await refreshSession()
      await refresh()
      return res
    } finally {
      loading.value = false
    }
  }

  return {
    organization,
    organizations,
    currentRole,
    members,
    loading,
    refresh,
    create: createOrganization,
    switch: switchOrganization,
    invite: inviteMember,
    remove: removeMember,
    listMembers: fetchMembers,
    join: joinOrganization,
  }
}
