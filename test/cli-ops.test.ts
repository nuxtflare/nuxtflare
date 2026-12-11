import { mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect, vi } from "vite-plus/test"

import { deploy } from "../src/cli/commands/deploy"
import { logs } from "../src/cli/commands/logs"
import { tunnel } from "../src/cli/commands/tunnel"

describe("CLI Production & Ops Tools (nf deploy, nf logs, nf tunnel)", () => {
  describe("nf deploy Command", () => {
    it("defines deploy command with preflight, healthcheck, and isolated preview arguments", () => {
      const meta = deploy.meta as any
      const args = deploy.args as any
      expect(meta?.name).toBe("deploy")
      expect(args).toHaveProperty("preflight")
      expect(args?.preflight?.default).toBe(true)
      expect(args).toHaveProperty("healthcheck")
      expect(args?.healthcheck?.default).toBe(true)
      expect(args).toHaveProperty("dryRun")
      expect(args).toHaveProperty("preview")
      expect(args).toHaveProperty("migrate")
      expect(args).toHaveProperty("provision")
    })

    it("runs pre-flight check and dryRun verification without crashing", async () => {
      const testDir = join(tmpdir(), `flare-deploy-test-${Date.now()}`)
      mkdirSync(testDir, { recursive: true })

      writeFileSync(
        join(testDir, "wrangler.json"),
        JSON.stringify({
          name: "test-edge-app",
          compatibility_date: "2024-09-23",
          d1_databases: [{ binding: "DB", database_name: "test_db", database_id: "test-uuid" }],
          kv_namespaces: [{ binding: "KV", id: "test-kv-id" }],
          r2_buckets: [{ binding: "BLOB", bucket_name: "test-bucket" }],
        }),
        "utf8",
      )

      const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {})

      try {
        await (deploy as any).run({
          args: {
            cwd: testDir,
            dryRun: true,
            build: false,
            preflight: true,
            healthcheck: false,
          },
        })

        const logsText = consoleLogSpy.mock.calls.map((c: any) => c.join(" ")).join("\n")
        expect(logsText).toContain("Running automated pre-flight checks")
        expect(logsText).toContain("Verified Cloudflare bindings (1 D1, 1 KV, 1 R2)")
        expect(logsText).toContain("Dry-run complete")
      } finally {
        consoleLogSpy.mockRestore()
        if (existsSync(testDir)) {
          rmSync(testDir, { recursive: true, force: true })
        }
      }
    })
  })

  describe("nf logs Command", () => {
    it("defines logs command with tail, format, and search options", () => {
      const meta = logs.meta as any
      const args = logs.args as any
      expect(meta?.name).toBe("logs")
      expect(args).toHaveProperty("tail")
      expect(args?.tail?.default).toBe(true)
      expect(args).toHaveProperty("format")
      expect(args?.format?.default).toBe("pretty")
      expect(args).toHaveProperty("search")
      expect(args).toHaveProperty("status")
    })
  })

  describe("nf tunnel Command", () => {
    it("defines tunnel command with port, url, and token arguments", () => {
      const meta = tunnel.meta as any
      const args = tunnel.args as any
      expect(meta?.name).toBe("tunnel")
      expect(args).toHaveProperty("port")
      expect(args?.port?.default).toBe("3000")
      expect(args).toHaveProperty("url")
      expect(args).toHaveProperty("token")
    })
  })
})
