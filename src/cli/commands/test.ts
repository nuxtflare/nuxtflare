import { spawn } from "node:child_process"

import { defineCommand } from "citty"

import { resolveBinaryPath } from "../../utils/pkg.js"

export const testCommand = defineCommand({
  meta: {
    name: "test",
    description: "Run automated tests against simulated Cloudflare edge environment",
  },
  args: {
    edge: {
      type: "boolean",
      description: "Enable Cloudflare Edge emulation test harness",
      default: true,
    },
    watch: {
      type: "boolean",
      description: "Run tests in watch mode",
      default: false,
    },
    filter: {
      type: "positional",
      description: "Test file or pattern filter",
      required: false,
    },
  },
  async run({ args }) {
    const cwd = process.cwd()

    console.log("\n🧪 NuxtFlare Cloudflare Edge Test Harness")
    console.log("   Setting up simulated Cloudflare Worker environment...\n")

    // Configure edge test environment variables
    process.env.FLARE_EDGE_TEST = "1"
    process.env.NODE_ENV = "test"

    // Detect test runner: vitest (preferred) or package manager / vp test
    const isWindows = process.platform === "win32"
    const vitestBin = resolveBinaryPath("vitest", cwd)
    let runner: string
    let runnerArgs: string[] = []

    if (vitestBin) {
      runner = vitestBin
      runnerArgs = [args.watch ? "watch" : "run"]
    } else {
      const vpBin = resolveBinaryPath("vp", cwd)
      if (vpBin) {
        runner = vpBin
        runnerArgs = ["test", args.watch ? "--watch" : "run"]
      } else {
        runner = isWindows ? "npx.cmd" : "npx"
        runnerArgs = ["vitest", args.watch ? "watch" : "run"]
      }
    }

    if (args.filter) {
      runnerArgs.push(args.filter)
    }

    console.log(`▶ Executing: ${runner} ${runnerArgs.join(" ")}\n`)

    return new Promise<void>((resolve, reject) => {
      let child
      if (isWindows) {
        const cmd = process.env.ComSpec || "cmd.exe"
        child = spawn(cmd, ["/d", "/s", "/c", runner, ...runnerArgs], {
          cwd,
          stdio: "inherit",
          shell: false,
          env: {
            ...process.env,
            FLARE_EDGE_TEST: "1",
          },
        })
      } else {
        child = spawn(runner, runnerArgs, {
          cwd,
          stdio: "inherit",
          shell: false,
          env: {
            ...process.env,
            FLARE_EDGE_TEST: "1",
          },
        })
      }

      child.on("close", (code) => {
        if (code === 0) {
          console.log("\n✅ All edge tests completed successfully!\n")
          resolve()
        } else {
          console.error(`\n❌ Tests failed with exit code ${code}\n`)
          process.exit(code || 1)
        }
      })

      child.on("error", (err) => {
        console.error("Failed to launch test runner:", err)
        reject(err)
      })
    })
  },
})
