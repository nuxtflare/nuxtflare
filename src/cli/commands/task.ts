import { readdirSync, readFileSync, statSync } from "node:fs"

import { defineCommand } from "citty"
import { resolve, join, extname } from "pathe"

interface DiscoveredTask {
  name: string
  file: string
  cron?: string
  description?: string
}

function scanTaskDir(dir: string, rootDir: string): DiscoveredTask[] {
  const results: DiscoveredTask[] = []

  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return results
  }

  for (const entry of entries) {
    const fullPath = join(dir, entry)
    let stat
    try {
      stat = statSync(fullPath)
    } catch {
      continue
    }

    if (stat.isDirectory()) {
      results.push(...scanTaskDir(fullPath, rootDir))
      continue
    }

    if (!stat.isFile()) continue
    if (!entry.endsWith(".ts") && !entry.endsWith(".js") && !entry.endsWith(".mjs")) continue
    if (entry.endsWith(".d.ts")) continue

    const relPath = fullPath.slice(rootDir.length + 1).replace(/\\/g, "/")
    const ext = extname(relPath)
    const taskName = relPath.slice(0, -ext.length).replace(/\//g, ":")

    let cron: string | undefined
    let description: string | undefined
    try {
      const content = readFileSync(fullPath, "utf8")
      const cronMatch = content.match(/cron:\s*["']([^"']+)["']/)
      if (cronMatch) cron = cronMatch[1]
      const descMatch = content.match(/description:\s*["']([^"']+)["']/)
      if (descMatch) description = descMatch[1]
    } catch {}

    results.push({ name: taskName, file: fullPath, cron, description })
  }

  return results
}

function findProjectTasks(cwd: string): DiscoveredTask[] {
  const tasksMap = new Map<string, DiscoveredTask>()
  const dirs = ["server/tasks", "server/cron"]

  for (const dir of dirs) {
    const tasksDir = resolve(cwd, dir)
    for (const task of scanTaskDir(tasksDir, tasksDir)) {
      if (!tasksMap.has(task.name)) {
        tasksMap.set(task.name, task)
      }
    }
  }

  return Array.from(tasksMap.values())
}

const taskList = defineCommand({
  meta: {
    name: "list",
    description: "List all scheduled tasks discovered in server/tasks/ and server/cron/",
  },
  args: {
    cwd: {
      type: "string",
      description: "Working directory",
      default: ".",
    },
  },
  run({ args }) {
    const cwd = resolve(process.cwd(), args.cwd)
    const tasks = findProjectTasks(cwd)

    if (tasks.length === 0) {
      console.log("\n⚡ [flare] No scheduled tasks found.")
      console.log("   Create tasks in server/tasks/ or server/cron/ using defineScheduledTask().\n")
      return
    }

    console.log(`\n🕐 [flare] Found ${tasks.length} scheduled task(s):\n`)
    const col1 = Math.max(4, ...tasks.map((t) => t.name.length))
    const col2 = Math.max(16, ...tasks.map((t) => (t.cron || "manual only").length))

    // Header
    console.log(`  ${"Task".padEnd(col1)}  ${"Cron".padEnd(col2)}  Description`)
    console.log(`  ${"─".repeat(col1)}  ${"─".repeat(col2)}  ${"─".repeat(32)}`)

    for (const task of tasks) {
      const cron = task.cron || "manual only"
      const desc = task.description || ""
      console.log(`  ${task.name.padEnd(col1)}  ${cron.padEnd(col2)}  ${desc}`)
    }

    console.log()
  },
})

const taskRun = defineCommand({
  meta: {
    name: "run",
    description: "Manually trigger a scheduled task via the running NuxtFlare dev server",
  },
  args: {
    name: {
      type: "positional",
      description: "Task name to run (e.g. cleanup or sync:users)",
      required: true,
    },
    host: {
      type: "string",
      description: "Dev server base URL",
      default: "http://localhost:3000",
    },
    payload: {
      type: "string",
      description: "JSON payload to pass to the task",
      default: "{}",
    },
  },
  async run({ args }) {
    const taskName = args.name
    const host = args.host.replace(/\/$/, "")

    let payload: Record<string, unknown> = {}
    try {
      payload = JSON.parse(args.payload || "{}")
    } catch {
      console.error("⚠️  [flare] Invalid --payload JSON, using empty payload.")
    }

    console.log(`\n🚀 [flare] Triggering task "${taskName}" on ${host}...`)

    let result: any
    try {
      let res = await fetch(`${host}/__flare/tasks/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task: taskName, payload }),
      })

      // Fallback in case endpoint is mounted under /_flare
      if (res.status === 404) {
        res = await fetch(`${host}/_flare/tasks/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task: taskName, payload }),
        })
      }

      if (!res.ok) {
        const text = await res.text()
        console.error(`\n❌ [flare] Server responded with ${res.status}: ${text}\n`)
        process.exit(1)
      }

      result = await res.json()
    } catch (err: any) {
      console.error(
        `\n❌ [flare] Could not reach dev server at ${host}. Make sure it is running.\n`,
        err?.message || err,
      )
      process.exit(1)
    }

    if (result?.ok) {
      console.log(`\n✅ [flare] Task "${taskName}" completed successfully.`)
      if (result.result !== undefined && result.result !== null) {
        console.log("\nResult:")
        console.log(JSON.stringify(result.result, null, 2))
      }
    } else {
      console.error(`\n❌ [flare] Task "${taskName}" failed: ${result?.error || "unknown error"}`)
      process.exit(1)
    }

    console.log()
  },
})

export const task = defineCommand({
  meta: {
    name: "task",
    description: "Manage and run NuxtFlare scheduled tasks",
  },
  subCommands: {
    list: taskList,
    ls: taskList,
    run: taskRun,
  },
})
