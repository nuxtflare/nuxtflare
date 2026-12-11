import { spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"

import { defineCommand } from "citty"
import { join, resolve } from "pathe"

import { resolveBinaryPath } from "../../utils/pkg.js"

export const logs = defineCommand({
  meta: {
    name: "logs",
    description: "Stream live Cloudflare Worker logs directly in the terminal (wrangler tail)",
  },
  args: {
    cwd: {
      type: "string",
      description: "Working directory",
      default: ".",
    },
    name: {
      type: "string",
      description: "Cloudflare Worker service name (auto-detected from wrangler.json)",
    },
    format: {
      type: "string",
      description: "Output format: pretty or json",
      default: "pretty",
    },
    status: {
      type: "string",
      description: "Filter by status: ok or error",
    },
    search: {
      type: "string",
      description: "Filter log messages containing specific query string",
    },
    env: {
      type: "string",
      description: "Cloudflare environment name (e.g. production, staging)",
    },
    tail: {
      type: "boolean",
      description: "Continuously stream live logs",
      default: true,
    },
  },
  async run({ args }) {
    const cwd = resolve(process.cwd(), args.cwd)
    const wranglerBin =
      resolveBinaryPath("wrangler", cwd) ||
      (process.platform === "win32" ? "wrangler.cmd" : "wrangler")

    // Determine Worker Name from args, candidate configs, or package.json
    let workerName = args.name
    if (!workerName) {
      const candidateConfigs = [
        resolve(cwd, ".output/server/wrangler.json"),
        resolve(cwd, "wrangler.jsonc"),
        resolve(cwd, "wrangler.json"),
        resolve(cwd, ".nuxt/wrangler.json"),
      ]
      for (const p of candidateConfigs) {
        if (existsSync(p)) {
          try {
            const parsed = JSON.parse(readFileSync(p, "utf8"))
            if (parsed.name) {
              workerName = parsed.name
              break
            }
          } catch {}
        }
      }
    }

    if (!workerName) {
      try {
        const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"))
        workerName = pkg.name?.replace(/[^a-z0-9_-]/g, "-")
      } catch {}
    }

    console.log(
      `\n📡 [flare] Streaming live logs for Cloudflare Worker: ${workerName || "default"}...\n`,
    )

    const tailArgs = ["tail"]
    if (workerName) {
      tailArgs.push(workerName)
    }
    if (args.format) {
      tailArgs.push("--format", args.format)
    }
    if (args.status) {
      tailArgs.push("--status", args.status)
    }
    if (args.search) {
      tailArgs.push("--search", args.search)
    }
    if (args.env) {
      tailArgs.push("--env", args.env)
    }

    console.log(`> wrangler ${tailArgs.join(" ")}\n`)
    console.log("Press Ctrl+C to exit streaming logs.\n")

    let child
    if (
      process.platform === "win32" &&
      (wranglerBin.endsWith(".cmd") || wranglerBin.endsWith(".bat"))
    ) {
      const cmd = process.env.ComSpec || "cmd.exe"
      child = spawn(cmd, ["/d", "/s", "/c", wranglerBin, ...tailArgs], {
        cwd,
        stdio: "inherit",
        shell: false,
      })
    } else {
      child = spawn(wranglerBin, tailArgs, {
        cwd,
        stdio: "inherit",
        shell: false,
      })
    }

    await new Promise<void>((resolvePromise) => {
      child.on("close", () => {
        resolvePromise()
      })
      process.on("SIGINT", () => {
        child.kill("SIGINT")
        resolvePromise()
      })
    })
  },
})
