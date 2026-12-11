import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect, vi } from "vite-plus/test"

import { deploy } from "../src/cli/commands/deploy"
import { doctor } from "../src/cli/commands/doctor"

describe("Deploy & Doctor Multi-Database Alignment", () => {
  it("nf doctor reports multi-database architecture and per-database migrations", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "flare-doctor-test-"))
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {})

    try {
      // 1. Primary D1 with migrations
      mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/schema/user.ts"), "export const user = {}")
      mkdirSync(join(tmpDir, "flare/db/migrations"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/migrations/0000_init.sql"), "-- sql")

      // 2. Secondary D1 (analytics) with migrations
      mkdirSync(join(tmpDir, "flare/db/d1-analytics"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/d1-analytics/schema.ts"), "export const events = {}")
      mkdirSync(join(tmpDir, "flare/db/d1-analytics/migrations"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/d1-analytics/migrations/0000_events.sql"), "-- sql")

      // 3. Secondary Postgres
      mkdirSync(join(tmpDir, "flare/db/postgres"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/postgres/schema.ts"), "export const warehouse = {}")

      // nuxt.config.ts
      writeFileSync(
        join(tmpDir, "nuxt.config.ts"),
        `export default defineNuxtConfig({ modules: ["nuxtflare"] })`,
      )

      await (doctor as any).run({
        args: {
          cwd: tmpDir,
          remote: false,
        },
      })

      const logsText = consoleLogSpy.mock.calls.map((c: any) => c.join(" ")).join("\n")

      // Doctor output should identify multi-database architecture
      expect(logsText).toContain("Multi-Database Architecture")
      expect(logsText).toContain("analytics")
      expect(logsText).toContain("ANALYTICS_DB")
      expect(logsText).toContain("POSTGRES_HD")

      // Doctor should inspect both migrations directories
      expect(logsText).toContain("Primary D1 Migrations")
      expect(logsText).toContain('D1 "analytics" Migrations')
    } finally {
      consoleLogSpy.mockRestore()
      if (existsSync(tmpDir)) {
        rmSync(tmpDir, { recursive: true, force: true })
      }
    }
  }, 15000)

  it("nf deploy verifies multi-D1 database bindings during pre-flight and dryRun", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "flare-deploy-multi-test-"))
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {})

    try {
      // 1. Primary D1
      mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/schema/user.ts"), "export const user = {}")
      mkdirSync(join(tmpDir, "flare/db/migrations"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/migrations/0000_init.sql"), "-- sql")

      // 2. Secondary D1 (analytics)
      mkdirSync(join(tmpDir, "flare/db/d1-analytics/migrations"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/d1-analytics/schema.ts"), "export const events = {}")
      writeFileSync(join(tmpDir, "flare/db/d1-analytics/migrations/0000_events.sql"), "-- sql")

      writeFileSync(
        join(tmpDir, "wrangler.json"),
        JSON.stringify({
          name: "test-multidb-app",
          compatibility_date: "2025-02-01",
          d1_databases: [
            { binding: "DB", database_name: "prod_main_db", database_id: "main-uuid" },
            {
              binding: "ANALYTICS_DB",
              database_name: "prod_analytics_db",
              database_id: "analytics-uuid",
            },
          ],
          kv_namespaces: [{ binding: "KV", id: "kv-uuid" }],
          r2_buckets: [{ binding: "BLOB", bucket_name: "blob-bucket" }],
        }),
      )

      await (deploy as any).run({
        args: {
          cwd: tmpDir,
          dryRun: true,
          build: false,
          preflight: true,
          healthcheck: false,
        },
      })

      const logsText = consoleLogSpy.mock.calls.map((c: any) => c.join(" ")).join("\n")

      expect(logsText).toContain("Running automated pre-flight checks")
      expect(logsText).toContain("Verified Cloudflare bindings (2 D1, 1 KV, 1 R2)")
      expect(logsText).toContain("Dry-run complete")
    } finally {
      consoleLogSpy.mockRestore()
      if (existsSync(tmpDir)) {
        rmSync(tmpDir, { recursive: true, force: true })
      }
    }
  }, 15000)
})
