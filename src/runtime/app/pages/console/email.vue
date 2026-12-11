<script setup lang="ts">
import { computed, ref } from "vue"

import { definePageMeta, useAsyncData, useRequestURL } from "#imports"

import ConsoleShell from "../../components/ConsoleShell.vue"

definePageMeta({
  layout: false,
})

interface DevEmailRecord {
  id: string
  to: string | string[]
  from: string
  subject: string
  html: string
  text: string
  timestamp: number
  headers?: Record<string, string>
  template?: string
  queued?: boolean
  opened?: boolean
  openCount?: number
  bounced?: boolean
  metadata?: Record<string, unknown>
}

interface EmailResponse {
  enabled: boolean
  config: {
    provider: string
    from: string
    devMailbox: boolean
  }
  messages: DevEmailRecord[]
  error?: string
}

const requestOrigin = import.meta.server ? useRequestURL().origin : ""

const {
  data: initialEmail,
  pending,
  refresh,
} = await useAsyncData<EmailResponse>("flare-console-email", () =>
  $fetch(`${requestOrigin}/__flare/api/console/email`),
)

const error = ref<string | null>(initialEmail.value?.error ?? null)
const search = ref("")
const filterTab = ref<"all" | "templates" | "queued" | "opened">("all")
const selectedId = ref<string | null>(null)
const previewMode = ref<"html" | "text" | "raw" | "headers">("html")

const showComposeModal = ref(false)
const sending = ref(false)
const composeForm = ref({
  from: initialEmail.value?.config?.from || "noreply@flare.local",
  to: "test@example.com",
  subject: "Test email from NuxtFlare Console",
  body: "Hello from NuxtFlare Dev Mailbox!",
  isHtml: false,
})

const messages = computed(() => initialEmail.value?.messages || [])

const filteredMessages = computed(() => {
  const q = search.value.trim().toLowerCase()
  return messages.value.filter((m) => {
    if (filterTab.value === "templates" && !m.template) return false
    if (filterTab.value === "queued" && !m.queued) return false
    if (filterTab.value === "opened" && !m.opened) return false
    if (!q) return true
    const toStr = Array.isArray(m.to) ? m.to.join(", ") : String(m.to || "")
    return (
      m.subject.toLowerCase().includes(q) ||
      m.from.toLowerCase().includes(q) ||
      toStr.toLowerCase().includes(q)
    )
  })
})

const selectedEmail = computed(() => messages.value.find((m) => m.id === selectedId.value) || null)

const stats = computed(() => {
  const list = messages.value
  const recipients = new Set<string>()
  let opened = 0
  let queued = 0
  for (const m of list) {
    if (m.opened) opened++
    if (m.queued) queued++
    const listTo = Array.isArray(m.to) ? m.to : [m.to]
    for (const addr of listTo) {
      if (addr) recipients.add(addr)
    }
  }
  return {
    total: list.length,
    opened,
    queued,
    recipients: recipients.size,
  }
})

function formatRecipients(to: string | string[]): string {
  return Array.isArray(to) ? to.join(", ") : String(to || "")
}

function formatUtc(ts?: number): string {
  if (!ts) return ""
  return `${new Date(ts).toISOString().replace("T", " ").slice(0, 19)} UTC`
}

function formatShortTime(ts?: number): string {
  if (!ts) return ""
  return new Date(ts).toISOString().slice(11, 19)
}

async function sendTestEmail() {
  if (!composeForm.value.to.trim() || !composeForm.value.subject.trim()) return
  sending.value = true
  error.value = null
  try {
    const res = await $fetch<{ ok: boolean; error?: string }>("/__flare/api/console/email", {
      method: "POST",
      body: {
        action: "send",
        from: composeForm.value.from.trim(),
        to: composeForm.value.to.trim(),
        subject: composeForm.value.subject.trim(),
        ...(composeForm.value.isHtml
          ? { html: composeForm.value.body }
          : { text: composeForm.value.body }),
      },
    })
    if (!res.ok) {
      error.value = res.error || "Failed to send test email"
      return
    }
    showComposeModal.value = false
    await refresh()
    if (messages.value.length > 0) {
      selectedId.value = messages.value[0]!.id
    }
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : "Failed to send test email"
  } finally {
    sending.value = false
  }
}

async function deleteEmail(id: string) {
  error.value = null
  try {
    const res = await $fetch<{ ok: boolean; error?: string }>("/__flare/api/console/email", {
      method: "POST",
      body: { action: "delete", id },
    })
    if (!res.ok) {
      error.value = res.error || "Failed to delete email"
      return
    }
    if (selectedId.value === id) selectedId.value = null
    await refresh()
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : "Failed to delete email"
  }
}

async function clearAll() {
  error.value = null
  try {
    await $fetch("/__flare/api/console/email", {
      method: "POST",
      body: { action: "clear" },
    })
    selectedId.value = null
    await refresh()
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : "Failed to clear mailbox"
  }
}
</script>

<template>
  <ConsoleShell title="Email">
    <template #panels>
      <!-- Panel 1: Email List -->
      <UDashboardPanel
        id="email-list"
        :default-size="28"
        :min-size="22"
        :max-size="38"
        resizable
        :class="selectedEmail ? 'hidden lg:flex' : 'flex'"
      >
        <UDashboardNavbar title="Email">
          <template #leading>
            <UDashboardSidebarCollapse />
          </template>
          <template #right>
            <div class="flex items-center gap-1.5">
              <USelect
                v-model="filterTab"
                size="xs"
                :items="[
                  { label: 'All', value: 'all' },
                  { label: 'Templates', value: 'templates' },
                  { label: 'Queued', value: 'queued' },
                  { label: 'Opened', value: 'opened' },
                ]"
                value-key="value"
                class="w-24"
              />
              <UButton
                size="xs"
                color="primary"
                icon="i-lucide-square-pen"
                aria-label="Compose email"
                @click="showComposeModal = true"
              />
              <UButton
                size="xs"
                variant="outline"
                color="neutral"
                icon="i-lucide-refresh-cw"
                :loading="pending"
                aria-label="Refresh mailbox"
                @click="refresh()"
              />
            </div>
          </template>
        </UDashboardNavbar>

        <div class="border-b border-default px-3 py-2">
          <UInput
            v-model="search"
            size="xs"
            icon="i-lucide-search"
            placeholder="Search subject, to, from..."
            class="w-full"
          />
        </div>

        <div
          v-if="filteredMessages.length === 0"
          class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted"
        >
          <UIcon name="i-lucide-mail" class="size-6 opacity-40" />
          <div>No intercepted emails yet.</div>
          <UButton
            size="xs"
            variant="soft"
            color="primary"
            icon="i-lucide-square-pen"
            label="Compose Test Email"
            @click="showComposeModal = true"
          />
        </div>

        <div v-else class="divide-y divide-default flex-1 overflow-y-auto">
          <button
            v-for="mail in filteredMessages"
            :key="mail.id"
            type="button"
            class="w-full text-left px-4 py-3 text-sm transition-colors border-l-2 hover:bg-elevated/60"
            :class="selectedId === mail.id ? 'border-primary bg-primary/5' : 'border-transparent'"
            @click="selectedId = mail.id"
          >
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="font-semibold truncate">{{ formatRecipients(mail.to) }}</span>
              <span class="text-[11px] text-muted font-mono shrink-0">
                {{ formatShortTime(mail.timestamp) }}
              </span>
            </div>
            <div class="text-xs font-medium truncate mt-0.5">{{ mail.subject }}</div>
            <div class="text-[11px] text-muted truncate mt-0.5">From: {{ mail.from }}</div>
            <div
              v-if="mail.template || mail.queued || mail.opened"
              class="flex flex-wrap gap-1 mt-1.5"
            >
              <UBadge v-if="mail.template" size="xs" color="primary" variant="subtle">
                {{ mail.template }}
              </UBadge>
              <UBadge v-if="mail.queued" size="xs" color="info" variant="subtle" label="queued" />
              <UBadge
                v-if="mail.opened"
                size="xs"
                color="success"
                variant="subtle"
                label="opened"
              />
            </div>
          </button>
        </div>
      </UDashboardPanel>

      <!-- Panel 2A: Stats Overview when no email selected -->
      <UDashboardPanel v-if="!selectedEmail" id="email-stats" class="hidden lg:flex">
        <UDashboardNavbar title="Overview">
          <template #right>
            <div class="flex items-center gap-2">
              <UButton
                v-if="messages.length > 0"
                size="xs"
                variant="outline"
                color="error"
                icon="i-lucide-trash-2"
                label="Clear"
                @click="clearAll"
              />
              <UBadge
                :color="initialEmail?.config?.devMailbox ? 'success' : 'neutral'"
                variant="subtle"
                size="xs"
                class="font-mono"
              >
                {{ initialEmail?.config?.devMailbox ? "Dev Intercept" : "Passthrough" }}
              </UBadge>
            </div>
          </template>
        </UDashboardNavbar>

        <div class="flex-1 space-y-4 overflow-y-auto p-4">
          <UAlert v-if="error" color="error" variant="subtle" :title="error" />

          <UAlert
            v-if="initialEmail && !initialEmail.enabled"
            color="warning"
            variant="subtle"
            title="Mail module is disabled"
            description="Set `mail: true` under `flare` in nuxt.config.ts to enable transactional email and local mailbox interception."
          />

          <div class="grid grid-cols-2 gap-3">
            <UCard>
              <div class="text-muted text-[11px] font-medium uppercase">Intercepted</div>
              <div class="mt-1 font-mono text-xl font-bold">{{ stats.total }}</div>
            </UCard>
            <UCard>
              <div class="text-muted text-[11px] font-medium uppercase">Opened</div>
              <div class="text-success mt-1 font-mono text-xl font-bold">{{ stats.opened }}</div>
            </UCard>
            <UCard>
              <div class="text-muted text-[11px] font-medium uppercase">Queued</div>
              <div class="text-info mt-1 font-mono text-xl font-bold">{{ stats.queued }}</div>
            </UCard>
            <UCard>
              <div class="text-muted text-[11px] font-medium uppercase">Recipients</div>
              <div class="mt-1 font-mono text-xl font-bold">{{ stats.recipients }}</div>
            </UCard>
          </div>

          <UCard>
            <template #header>
              <h2 class="font-semibold text-xs uppercase tracking-wide text-muted">
                Mail Configuration
              </h2>
            </template>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
              <div class="border border-default rounded-md p-3">
                <div class="text-muted">Provider</div>
                <div class="font-semibold mt-0.5">
                  {{ initialEmail?.config?.provider || "cloudflare" }}
                </div>
              </div>
              <div class="border border-default rounded-md p-3">
                <div class="text-muted">Default From</div>
                <div class="font-semibold mt-0.5">
                  {{ initialEmail?.config?.from || "noreply@flare.local" }}
                </div>
              </div>
            </div>
          </UCard>

          <div
            class="border border-dashed border-default text-muted flex flex-col items-center gap-2 rounded-xl py-10 text-center text-xs"
          >
            <UIcon name="i-lucide-mouse-pointer-click" class="size-6 opacity-40" />
            <span>Select an email from the list to preview HTML, plain text, and headers</span>
          </div>
        </div>
      </UDashboardPanel>

      <!-- Panel 2B: Selected Email Detail -->
      <UDashboardPanel v-else id="email-detail" class="flex">
        <UDashboardNavbar :title="selectedEmail.subject">
          <template #leading>
            <UDashboardSidebarCollapse />
            <UButton
              variant="ghost"
              size="xs"
              icon="i-lucide-arrow-left"
              class="lg:hidden"
              aria-label="Back to list"
              @click="selectedId = null"
            />
          </template>
          <template #right>
            <div class="flex items-center gap-1">
              <UButton
                color="error"
                variant="ghost"
                size="xs"
                icon="i-lucide-trash-2"
                title="Delete"
                @click="deleteEmail(selectedEmail.id)"
              />
              <span class="text-muted/30 px-1">|</span>
              <UButton
                variant="ghost"
                size="xs"
                icon="i-lucide-x"
                title="Close"
                @click="selectedId = null"
              />
            </div>
          </template>
        </UDashboardNavbar>

        <div class="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          <UAlert v-if="error" color="error" variant="subtle" :title="error" />

          <!-- Envelope Meta -->
          <div
            class="border border-default bg-elevated/40 space-y-1.5 rounded-lg p-3 font-mono text-[11px]"
          >
            <div class="flex gap-2">
              <span class="text-muted w-16 shrink-0">From</span>
              <span class="truncate">{{ selectedEmail.from }}</span>
            </div>
            <div class="flex gap-2">
              <span class="text-muted w-16 shrink-0">To</span>
              <span class="truncate">{{ formatRecipients(selectedEmail.to) }}</span>
            </div>
            <div class="flex gap-2">
              <span class="text-muted w-16 shrink-0">Sent</span>
              <span class="text-muted">{{ formatUtc(selectedEmail.timestamp) }}</span>
            </div>
            <div class="flex gap-2">
              <span class="text-muted w-16 shrink-0">ID</span>
              <span class="truncate text-muted">{{ selectedEmail.id }}</span>
            </div>
          </div>

          <!-- Preview Mode Switcher -->
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              v-for="mode in [
                { key: 'html', label: 'HTML Preview' },
                { key: 'text', label: 'Plain Text' },
                { key: 'raw', label: 'Raw HTML' },
                { key: 'headers', label: 'Headers & Meta' },
              ] as const"
              :key="mode.key"
              size="xs"
              :variant="previewMode === mode.key ? 'solid' : 'outline'"
              :color="previewMode === mode.key ? 'primary' : 'neutral'"
              :label="mode.label"
              @click="previewMode = mode.key"
            />
          </div>

          <!-- Preview Content -->
          <div v-if="previewMode === 'html'">
            <iframe
              v-if="selectedEmail.html"
              :srcdoc="selectedEmail.html"
              sandbox=""
              class="w-full min-h-[460px] rounded-lg border border-default bg-white"
              title="Email HTML Preview"
            />
            <div v-else class="py-8 text-center text-xs text-muted">
              No HTML body — switch to Plain Text.
            </div>
          </div>

          <pre
            v-else-if="previewMode === 'text'"
            class="text-xs font-mono whitespace-pre-wrap bg-elevated p-4 rounded-lg border border-default overflow-x-auto"
            >{{ selectedEmail.text || "(empty plain text body)" }}</pre>

          <pre
            v-else-if="previewMode === 'raw'"
            class="text-xs font-mono whitespace-pre-wrap bg-elevated p-4 rounded-lg border border-default overflow-x-auto"
            >{{ selectedEmail.html || "(empty HTML body)" }}</pre>

          <pre
            v-else
            class="text-xs font-mono whitespace-pre-wrap bg-elevated p-4 rounded-lg border border-default overflow-x-auto"
            >{{
              JSON.stringify(
                {
                  headers: selectedEmail.headers || {},
                  template: selectedEmail.template || null,
                  queued: Boolean(selectedEmail.queued),
                  opened: Boolean(selectedEmail.opened),
                  openCount: selectedEmail.openCount || 0,
                  metadata: selectedEmail.metadata || {},
                },
                null,
                2,
              )
            }}</pre>
        </div>
      </UDashboardPanel>

      <!-- Compose Test Email Modal -->
      <UModal v-model:open="showComposeModal" title="Compose Test Email">
        <template #body>
          <form class="space-y-3" @submit.prevent="sendTestEmail">
            <div>
              <label class="block text-xs text-muted mb-1">From</label>
              <UInput v-model="composeForm.from" size="sm" class="font-mono w-full" />
            </div>
            <div>
              <label class="block text-xs text-muted mb-1">To</label>
              <UInput
                v-model="composeForm.to"
                size="sm"
                placeholder="user@example.com"
                class="font-mono w-full"
              />
            </div>
            <div>
              <label class="block text-xs text-muted mb-1">Subject</label>
              <UInput v-model="composeForm.subject" size="sm" class="w-full" />
            </div>
            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-xs text-muted">Body</label>
                <UCheckbox v-model="composeForm.isHtml" label="Send as HTML" />
              </div>
              <UTextarea v-model="composeForm.body" :rows="5" class="font-mono text-xs w-full" />
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <UButton
                size="sm"
                variant="outline"
                color="neutral"
                label="Cancel"
                @click="showComposeModal = false"
              />
              <UButton
                type="submit"
                size="sm"
                color="primary"
                icon="i-lucide-send"
                :loading="sending"
                label="Send Test Email"
              />
            </div>
          </form>
        </template>
      </UModal>
    </template>
  </ConsoleShell>
</template>
