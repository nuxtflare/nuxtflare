<script setup lang="ts">
import { computed, ref } from "vue"

import { definePageMeta, useAsyncData, useRequestURL } from "#imports"

import ConsoleShell from "../../components/ConsoleShell.vue"

definePageMeta({
  layout: false,
})

interface DiscoveredDb {
  name: string
  binding: string
  isPrimary: boolean
  dialect: string
}

interface DbColumn {
  name: string
  type: string
  pk: number
  notnull: number
}

interface MigrationStatusItem {
  name: string
  binding: string
  dialect: string
  migrationsDir: string
  sqlFiles: string[]
  applied: Array<{ id: number; hash: string; created_at: number }>
  pendingCount: number
  lockedBy: string | null
  lockExpiresAt: number | null
  status: "up_to_date" | "pending" | "no_migrations"
}

interface DbResponse {
  databases: DiscoveredDb[]
  binding: string | null
  tables: string[]
  migrations?: MigrationStatusItem[]
  table?: string
  columns?: DbColumn[]
  rows?: Record<string, unknown>[]
  total?: number
  limit?: number
  offset?: number
  error?: string
}

const requestOrigin = import.meta.server ? useRequestURL().origin : ""

const { data: initialDb } = await useAsyncData<DbResponse>("flare-console-db", () =>
  $fetch(`${requestOrigin}/__flare/api/console/databases`),
)

const dbLoading = ref(false)
const dbError = ref<string | null>(initialDb.value?.error ?? null)
const databases = ref<DiscoveredDb[]>(initialDb.value?.databases || [])
const selectedBinding = ref<string>(initialDb.value?.binding || "")
const tables = ref<string[]>(initialDb.value?.tables || [])
const migrations = ref<MigrationStatusItem[]>(initialDb.value?.migrations || [])
const activeTab = ref<"tables" | "migrations">("tables")
const selectedTable = ref<string>("")
const columns = ref<DbColumn[]>([])
const rows = ref<Record<string, unknown>[]>([])
const totalRows = ref(0)
const offset = ref(0)
const limit = 50

const sqlInput = ref("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;")
const sqlRunning = ref(false)
const sqlResults = ref<Record<string, unknown>[] | null>(null)
const sqlMeta = ref<Record<string, unknown> | null>(null)
const studioLaunching = ref(false)
const studioUrl = ref<string | null>(
  initialDb.value && "studio" in initialDb.value && (initialDb.value as any).studio?.port
    ? `https://local.drizzle.studio/?port=${(initialDb.value as any).studio.port}`
    : null,
)

async function openDrizzleStudio() {
  studioLaunching.value = true
  dbError.value = null
  try {
    const res = await $fetch<{
      ok: boolean
      url?: string
      error?: string
    }>("/__flare/api/console/databases", {
      method: "POST",
      body: {
        action: "launch-studio",
        binding: selectedBinding.value,
      },
    })
    if (!res.ok || !res.url) {
      dbError.value = res.error || "Failed to launch Drizzle Studio"
      return
    }
    studioUrl.value = res.url
    if (import.meta.client) {
      window.open(res.url, "_blank", "noopener,noreferrer")
    }
  } catch (err: unknown) {
    dbError.value = err instanceof Error ? err.message : "Failed to launch Drizzle Studio"
  } finally {
    studioLaunching.value = false
  }
}

async function loadTables(binding?: string) {
  dbLoading.value = true
  dbError.value = null
  try {
    const params = new URLSearchParams()
    const targetBinding = binding || selectedBinding.value
    if (targetBinding) params.set("binding", targetBinding)
    const res = await $fetch<DbResponse>(`/__flare/api/console/databases?${params.toString()}`)
    databases.value = res.databases || []
    if (res.binding) selectedBinding.value = res.binding
    tables.value = res.tables || []
    if (res.migrations) migrations.value = res.migrations
    selectedTable.value = ""
    rows.value = []
    columns.value = []
    if (res.error) dbError.value = res.error
  } catch (err: unknown) {
    dbError.value = err instanceof Error ? err.message : "Failed to load databases"
  } finally {
    dbLoading.value = false
  }
}

async function selectTable(tableName: string, newOffset = 0) {
  selectedTable.value = tableName
  offset.value = newOffset
  dbLoading.value = true
  dbError.value = null
  try {
    const params = new URLSearchParams({
      table: tableName,
      limit: String(limit),
      offset: String(newOffset),
    })
    if (selectedBinding.value) params.set("binding", selectedBinding.value)
    const res = await $fetch<DbResponse>(`/__flare/api/console/databases?${params.toString()}`)
    columns.value = res.columns || []
    rows.value = res.rows || []
    totalRows.value = res.total ?? 0
    if (res.error) dbError.value = res.error
  } catch (err: unknown) {
    dbError.value = err instanceof Error ? err.message : "Failed to load table rows"
  } finally {
    dbLoading.value = false
  }
}

const pendingDestructiveSql = ref(false)

function isDestructiveSql(sql: string): boolean {
  return /\b(DROP|TRUNCATE|ALTER|DELETE)\b/i.test(sql)
}

async function runSql(confirmDestructive = false) {
  const trimmed = sqlInput.value.trim()
  if (!trimmed) return
  if (!confirmDestructive && isDestructiveSql(trimmed)) {
    pendingDestructiveSql.value = true
    return
  }
  pendingDestructiveSql.value = false
  sqlRunning.value = true
  dbError.value = null
  try {
    const res = await $fetch<{
      ok: boolean
      requiresConfirm?: boolean
      warning?: string
      results?: Record<string, unknown>[]
      meta?: Record<string, unknown>
      error?: string
    }>("/__flare/api/console/databases", {
      method: "POST",
      body: {
        binding: selectedBinding.value,
        sql: sqlInput.value,
        confirm: confirmDestructive,
      },
    })
    if (res.requiresConfirm) {
      pendingDestructiveSql.value = true
      return
    }
    if (!res.ok) {
      dbError.value = res.error || res.warning || "Query failed"
      return
    }
    sqlResults.value = res.results || []
    sqlMeta.value = res.meta || null
  } catch (err: unknown) {
    dbError.value = err instanceof Error ? err.message : "Failed to execute SQL"
  } finally {
    sqlRunning.value = false
  }
}

const sqlColumns = computed(() => {
  if (!sqlResults.value || sqlResults.value.length === 0) return []
  return Object.keys(sqlResults.value[0]!)
})

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return "NULL"
  if (typeof val === "object") return JSON.stringify(val)
  const str = String(val)
  return str.length > 80 ? `${str.slice(0, 80)}…` : str
}

function formatMigrationTime(ts?: number): string {
  if (!ts) return ""
  return `${new Date(ts).toISOString().replace("T", " ").slice(0, 19)} UTC`
}

const totalPendingMigrations = computed(() =>
  migrations.value.reduce((sum, m) => sum + (m.pendingCount || 0), 0),
)

const toolbarLinks = computed(() => [
  [
    {
      label: "Tables & SQL",
      icon: "i-lucide-table",
      badge: tables.value.length,
      active: activeTab.value === "tables",
      onSelect: () => {
        activeTab.value = "tables"
      },
    },
    {
      label: "Migrations",
      icon: "i-lucide-git-branch",
      badge:
        totalPendingMigrations.value > 0
          ? `${totalPendingMigrations.value} pending`
          : migrations.value.length,
      active: activeTab.value === "migrations",
      onSelect: () => {
        activeTab.value = "migrations"
      },
    },
  ],
])
</script>

<template>
  <ConsoleShell title="Databases (D1)">
    <template #actions>
      <div class="flex items-center gap-2">
        <UButton
          size="xs"
          variant="soft"
          color="primary"
          icon="i-lucide-external-link"
          :loading="studioLaunching"
          label="Open Drizzle Studio"
          @click="openDrizzleStudio"
        />
        <UButton
          size="xs"
          variant="outline"
          color="neutral"
          icon="i-lucide-refresh-cw"
          :loading="dbLoading"
          label="Refresh"
          @click="selectedTable ? selectTable(selectedTable, offset) : loadTables()"
        />
      </div>
    </template>

    <template #toolbar>
      <UDashboardToolbar>
        <UNavigationMenu :items="toolbarLinks" highlight class="-mx-1 flex-1" />
      </UDashboardToolbar>
    </template>

    <div class="space-y-6">
      <UAlert v-if="dbError" color="error" variant="subtle" :title="dbError" />
      <UAlert v-if="studioUrl" color="primary" variant="subtle" title="Drizzle Studio is running">
        <template #description>
          <a
            :href="studioUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="underline font-mono text-xs"
          >
            {{ studioUrl }}
          </a>
        </template>
      </UAlert>

      <div v-if="databases.length > 0" class="flex flex-wrap items-center gap-2">
        <UButton
          v-for="db in databases"
          :key="db.binding"
          size="xs"
          :variant="selectedBinding === db.binding ? 'solid' : 'outline'"
          :color="selectedBinding === db.binding ? 'primary' : 'neutral'"
          @click="loadTables(db.binding)"
        >
          <span>{{ db.binding }}</span>
          <span v-if="db.isPrimary" class="opacity-75">(primary)</span>
        </UButton>
      </div>

      <UCard v-if="databases.length === 0 && !dbLoading">
        <div class="text-sm text-muted">
          No databases configured. Enable <code>db: true</code> in <code>nuxt.config.ts</code> or
          add schemas in <code>flare/db/</code>.
        </div>
      </UCard>

      <div v-else-if="activeTab === 'migrations'" class="space-y-4">
        <UCard v-for="mig in migrations" :key="mig.binding">
          <template #header>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 font-mono text-sm font-semibold">
                <span>{{ mig.name }}</span>
                <UBadge color="neutral" variant="subtle" size="xs" :label="mig.binding" />
                <UBadge color="neutral" variant="outline" size="xs" :label="mig.dialect" />
              </div>
              <div class="flex items-center gap-2">
                <UBadge
                  v-if="mig.lockedBy"
                  color="error"
                  variant="subtle"
                  size="xs"
                  :label="`Locked by ${mig.lockedBy}`"
                />
                <UBadge
                  :color="
                    mig.status === 'up_to_date'
                      ? 'success'
                      : mig.status === 'pending'
                        ? 'warning'
                        : 'neutral'
                  "
                  variant="subtle"
                  size="xs"
                  :label="
                    mig.status === 'up_to_date'
                      ? 'Up to date'
                      : mig.status === 'pending'
                        ? `${mig.pendingCount} pending`
                        : 'No SQL files'
                  "
                />
              </div>
            </div>
          </template>

          <div class="space-y-4 text-xs">
            <div class="font-mono text-muted">
              Directory: <code>{{ mig.migrationsDir }}</code> · SQL files:
              {{ mig.sqlFiles.length }} · Applied: {{ mig.applied.length }}
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <div class="font-semibold mb-2">SQL Files on Disk ({{ mig.sqlFiles.length }})</div>
                <div v-if="mig.sqlFiles.length === 0" class="text-muted">
                  Run <code>nf db generate</code> to create migrations.
                </div>
                <div v-else class="space-y-1 font-mono">
                  <div
                    v-for="file in mig.sqlFiles"
                    :key="file"
                    class="border border-default rounded px-2.5 py-1.5"
                  >
                    {{ file }}
                  </div>
                </div>
              </div>

              <div>
                <div class="font-semibold mb-2">
                  Applied in <code>__drizzle_migrations</code> ({{ mig.applied.length }})
                </div>
                <div v-if="mig.applied.length === 0" class="text-muted">
                  No migrations applied in local D1 yet.
                </div>
                <div v-else class="space-y-1 font-mono">
                  <div
                    v-for="row in mig.applied"
                    :key="row.id"
                    class="flex items-center justify-between gap-2 border border-default rounded px-2.5 py-1.5"
                  >
                    <span class="truncate">#{{ row.id }} · {{ row.hash.slice(0, 12) }}</span>
                    <span class="text-muted shrink-0">{{
                      formatMigrationTime(row.created_at)
                    }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </UCard>
      </div>

      <div v-else class="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <!-- Tables List -->
        <UCard class="lg:col-span-1">
          <template #header>
            <div class="flex items-center justify-between">
              <h2 class="font-semibold text-sm">Tables ({{ tables.length }})</h2>
            </div>
          </template>
          <div v-if="tables.length === 0" class="text-xs text-muted">No tables found yet.</div>
          <div v-else class="space-y-1">
            <UButton
              v-for="tbl in tables"
              :key="tbl"
              size="xs"
              block
              :variant="selectedTable === tbl ? 'soft' : 'ghost'"
              :color="selectedTable === tbl ? 'primary' : 'neutral'"
              icon="i-lucide-table"
              class="justify-start font-mono"
              :label="tbl"
              @click="selectTable(tbl, 0)"
            />
          </div>
        </UCard>

        <!-- Table Rows & SQL Runner -->
        <div class="lg:col-span-3 space-y-6">
          <UCard v-if="selectedTable">
            <template #header>
              <div class="flex items-center justify-between">
                <div class="font-mono text-sm font-semibold">
                  {{ selectedTable }}
                  <span class="text-xs text-muted font-normal ml-2">({{ totalRows }} rows)</span>
                </div>
                <div class="flex items-center gap-2">
                  <UButton
                    size="xs"
                    variant="outline"
                    color="neutral"
                    :disabled="offset === 0"
                    label="Prev"
                    @click="selectTable(selectedTable, Math.max(0, offset - limit))"
                  />
                  <UButton
                    size="xs"
                    variant="outline"
                    color="neutral"
                    :disabled="offset + limit >= totalRows"
                    label="Next"
                    @click="selectTable(selectedTable, offset + limit)"
                  />
                </div>
              </div>
            </template>

            <div v-if="rows.length === 0" class="py-6 text-center text-sm text-muted">
              Table is empty.
            </div>
            <div v-else class="overflow-x-auto">
              <table class="w-full text-xs font-mono border-collapse">
                <thead>
                  <tr class="border-b border-default text-left text-muted">
                    <th v-for="col in columns" :key="col.name" class="py-2 pr-4 font-semibold">
                      {{ col.name }}
                      <span v-if="col.pk" class="text-primary ml-1">PK</span>
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr v-for="(row, idx) in rows" :key="idx">
                    <td v-for="col in columns" :key="col.name" class="py-2 pr-4 whitespace-nowrap">
                      {{ formatCell(row[col.name]) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </UCard>

          <!-- SQL Query Runner -->
          <UCard>
            <template #header>
              <div class="flex items-center justify-between">
                <h2 class="font-semibold text-sm">SQL Query Runner</h2>
                <UButton
                  size="xs"
                  color="primary"
                  icon="i-lucide-play"
                  :loading="sqlRunning"
                  label="Run Query"
                  @click="runSql()"
                />
              </div>
            </template>

            <div class="space-y-4">
              <UAlert
                v-if="pendingDestructiveSql"
                color="warning"
                variant="subtle"
                title="Destructive SQL statement detected (DROP / TRUNCATE / ALTER / DELETE)"
                description="Review your query carefully before executing against your local D1 database."
              >
                <template #actions>
                  <div class="flex items-center gap-2">
                    <UButton size="xs" color="error" label="Run Anyway" @click="runSql(true)" />
                    <UButton
                      size="xs"
                      variant="outline"
                      color="neutral"
                      label="Cancel"
                      @click="pendingDestructiveSql = false"
                    />
                  </div>
                </template>
              </UAlert>
              <UTextarea
                v-model="sqlInput"
                :rows="4"
                class="w-full font-mono text-xs"
                placeholder="SELECT * FROM user LIMIT 20;"
                @keydown.ctrl.enter="runSql()"
              />

              <div v-if="sqlResults !== null">
                <div class="text-xs text-muted mb-2 font-mono">
                  Returned {{ sqlResults.length }} row(s)
                  <span v-if="sqlMeta?.duration">
                    · {{ Number(sqlMeta.duration).toFixed(2) }}ms</span
                  >
                </div>
                <div v-if="sqlResults.length > 0" class="overflow-x-auto">
                  <table class="w-full text-xs font-mono border-collapse">
                    <thead>
                      <tr class="border-b border-default text-left text-muted">
                        <th v-for="col in sqlColumns" :key="col" class="py-2 pr-4 font-semibold">
                          {{ col }}
                        </th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-default">
                      <tr v-for="(row, idx) in sqlResults" :key="idx">
                        <td
                          v-for="col in sqlColumns"
                          :key="col"
                          class="py-2 pr-4 whitespace-nowrap"
                        >
                          {{ formatCell(row[col]) }}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </UCard>
        </div>
      </div>
    </div>
  </ConsoleShell>
</template>
