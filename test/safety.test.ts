import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"

import { join } from "pathe"
import { describe, it, expect, beforeEach, afterEach } from "vite-plus/test"

import { rollback } from "../src/cli/commands/db/rollback"
import { secret } from "../src/cli/commands/secret"

describe("CLI Secret & Database Safety commands", () => {
  const testDir = join(process.cwd(), "test-fixtures-safety")

  beforeEach(() => {
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true, force: true })
    }
    mkdirSync(testDir, { recursive: true })
  })

  afterEach(() => {
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true, force: true })
    }
  })

  it("secret command has push and pull subcommands", () => {
    const subCommands = secret.subCommands as any
    expect(subCommands).toBeDefined()
    expect(subCommands?.push).toBeDefined()
    expect(subCommands?.pull).toBeDefined()
  })

  it("rollback command is defined with args", () => {
    const meta = rollback.meta as any
    const args = rollback.args as any
    expect(meta?.name).toBe("rollback")
    expect(args?.name).toBeDefined()
    expect(args?.backupId).toBeDefined()
  })

  it("handles empty .env in secret push without error", async () => {
    writeFileSync(join(testDir, ".env"), "PORT=3000\nNODE_ENV=development\n", "utf8")

    const subCommands = secret.subCommands as any
    await subCommands!.push.run!({
      rawArgs: [],
      args: {
        cwd: testDir,
      },
    })
  })
})
