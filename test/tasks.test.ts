import { mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect, vi } from "vite-plus/test"

import { createWranglerConfig } from "../src/dev/wrangler"
import { defineScheduledTask } from "../src/runtime/server/utils/scheduled-task"
import { findScheduledTasks } from "../src/utils/tasks"

describe("Scheduled Tasks Engine", () => {
  it("defineScheduledTask returns the definition unchanged (type-safe identity)", () => {
    const taskDef = {
      cron: "0 0 * * *",
      description: "Daily midnight cleanup",
      run: vi.fn().mockResolvedValue({ success: true }),
    }

    const result = defineScheduledTask(taskDef)
    expect(result).toBe(taskDef)
    expect(result.cron).toBe("0 0 * * *")
    expect(result.description).toBe("Daily midnight cleanup")
  })

  it("findScheduledTasks discovers defineScheduledTask files and extracts cron declarations", () => {
    const testDir = join(tmpdir(), `flare-task-test-${Date.now()}`)
    const tasksDir = join(testDir, "server", "tasks")
    mkdirSync(tasksDir, { recursive: true })

    const sampleTaskContent = `
import { defineScheduledTask } from "nuxtflare/runtime"

export default defineScheduledTask({
  cron: "*/15 * * * *",
  description: "Synchronize user cache every 15 minutes",
  async run({ payload }) {
    return { ok: true }
  }
})
`
    writeFileSync(join(tasksDir, "sync-cache.ts"), sampleTaskContent, "utf8")

    try {
      const discovered = findScheduledTasks([{ cwd: testDir }])
      expect(discovered.length).toBe(1)
      expect(discovered[0].name).toBe("sync-cache")
      expect(discovered[0].cron).toBe("*/15 * * * *")
      expect(discovered[0].description).toBe("Synchronize user cache every 15 minutes")
    } finally {
      if (existsSync(testDir)) {
        rmSync(testDir, { recursive: true, force: true })
      }
    }
  })

  it("automatically generates wrangler cron triggers from task files with zero config in nuxt.config", async () => {
    const testDir = join(tmpdir(), `flare-cron-auto-${Date.now()}`)
    const tasksDir = join(testDir, "server", "tasks")
    mkdirSync(tasksDir, { recursive: true })

    const taskContent = `
export default defineScheduledTask({
  cron: "0 2 * * *",
  description: "Nightly backup at 2 AM",
  async run() { return { ok: true } }
})
`
    writeFileSync(join(tasksDir, "nightly.ts"), taskContent, "utf8")

    const mockNuxt: any = {
      options: {
        rootDir: testDir,
        serverDir: join(testDir, "server"),
        srcDir: testDir,
        buildDir: join(testDir, ".nuxt"),
        compatibilityDate: "2025-02-01",
        _layers: [{ cwd: testDir, config: {} }],
      },
    }

    try {
      // 1. Zero config ({}) -> cron is auto-detected from server/tasks/
      const config = await createWranglerConfig(mockNuxt, {} as any)
      expect(config.triggers).toBeDefined()
      expect(config.triggers.crons).toContain("0 2 * * *")

      // 2. Explicit opt-out ({ cron: false }) -> triggers MUST NOT be generated
      const disabledConfig = await createWranglerConfig(mockNuxt, { cron: false } as any)
      expect(disabledConfig.triggers).toBeUndefined()
    } finally {
      if (existsSync(testDir)) {
        rmSync(testDir, { recursive: true, force: true })
      }
    }
  })
})
