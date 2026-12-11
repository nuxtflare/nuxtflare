import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it, vi } from "vite-plus/test"

vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import { doctor } from "../src/cli/commands/doctor"

describe("Doctor Zero-Config Edge Primitives & AI Reporting", () => {
  it("reports discovered agents, tools, bots, mcp, jobs, workflows, and email handlers", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "flare-doctor-primitives-"))
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {})

    try {
      const serverDir = join(tmpDir, "server")

      // 1. Agents
      mkdirSync(join(serverDir, "agents"), { recursive: true })
      writeFileSync(join(serverDir, "agents/support.ts"), "export default defineAgent({})")

      // 2. Tools
      mkdirSync(join(serverDir, "tools"), { recursive: true })
      writeFileSync(join(serverDir, "tools/calculator.ts"), "export const add = defineTool({})")

      // 3. Bots
      mkdirSync(join(serverDir, "bots"), { recursive: true })
      writeFileSync(join(serverDir, "bots/telegram.ts"), "export default defineBotHandler({})")

      // 4. MCP
      mkdirSync(join(serverDir, "mcp"), { recursive: true })
      writeFileSync(join(serverDir, "mcp/index.ts"), "export default defineMcpServer({})")

      // 5. Jobs
      mkdirSync(join(serverDir, "jobs"), { recursive: true })
      writeFileSync(join(serverDir, "jobs/send-email.ts"), "export default defineJob({})")

      // 6. Workflows
      mkdirSync(join(serverDir, "workflows"), { recursive: true })
      writeFileSync(join(serverDir, "workflows/onboarding.ts"), "export default defineWorkflow({})")

      // 7. Email
      mkdirSync(join(serverDir, "email"), { recursive: true })
      writeFileSync(join(serverDir, "email/inbound.ts"), "export default defineEmailHandler({})")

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

      // Check category header
      expect(logsText).toContain("Zero-Config Edge Primitives & AI")

      // Check each primitive item
      expect(logsText).toContain("AI Agents (server/agents/)")
      expect(logsText).toContain("support")

      expect(logsText).toContain("Agent Tools (server/tools/)")
      expect(logsText).toContain("calculator")

      expect(logsText).toContain("Bot Webhooks (server/bots/)")
      expect(logsText).toContain("telegram")
      expect(logsText).toContain("/api/bots/telegram")

      expect(logsText).toContain("MCP Servers (server/mcp/)")
      expect(logsText).toContain("default")
      expect(logsText).toContain("/mcp")

      expect(logsText).toContain("Background Jobs (server/jobs/)")
      expect(logsText).toContain("send-email")

      expect(logsText).toContain("Workflows (server/workflows/)")
      expect(logsText).toContain("onboarding")

      expect(logsText).toContain("Email Handlers (server/email/)")
      expect(logsText).toContain("inbound")
    } finally {
      consoleLogSpy.mockRestore()
      if (existsSync(tmpDir)) {
        rmSync(tmpDir, { recursive: true, force: true })
      }
    }
  }, 15000)
})
