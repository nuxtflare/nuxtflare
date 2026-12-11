import { stdin, stdout } from "node:process"
import readline from "node:readline/promises"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import {
  deleteCloudflareWorker,
  getCloudflareAuth,
  listCloudflareWorkers,
} from "../../utils/cloudflare-api.js"
import { ensurePackage, spawnBinSync } from "../../utils/pkg.js"
import { getWranglerBin, loadDotEnv } from "../utils.js"

export const deleteCommand = defineCommand({
  meta: {
    name: "delete",
    description: "Delete a deployed Worker service from Cloudflare",
  },
  args: {
    name: {
      type: "positional",
      description: "Name of the Cloudflare Worker service to delete (e.g. flare-starter)",
      required: false,
    },
    force: {
      type: "boolean",
      alias: "f",
      description: "Delete even if other Workers or routes depend on it",
      default: false,
    },
    yes: {
      type: "boolean",
      alias: "y",
      description: "Skip interactive confirmation prompt",
      default: false,
    },
    dryRun: {
      type: "boolean",
      description: "Dry run validation without actually deleting from Cloudflare",
      default: false,
    },
    env: {
      type: "string",
      description: "Target Cloudflare environment (if configured)",
    },
    cwd: {
      type: "string",
      description: "Working directory",
      default: ".",
    },
  },
  async run({ args }) {
    const cwd = resolve(process.cwd(), args.cwd)
    loadDotEnv(cwd)

    const auth = await getCloudflareAuth(cwd)

    let workerName = args.name

    // Check if passed via flag --name
    if (!workerName) {
      const nameFlagIdx = process.argv.indexOf("--name")
      if (nameFlagIdx !== -1 && process.argv[nameFlagIdx + 1]) {
        workerName = process.argv[nameFlagIdx + 1]
      }
    }

    // Interactive picker if no name is provided and running in TTY
    if (!workerName && stdin.isTTY) {
      try {
        if (auth) {
          process.stdout.write("🔍 [flare] Fetching deployed Workers from Cloudflare...\n")
          const workers = await listCloudflareWorkers(auth)
          if (workers.length > 0) {
            console.log("\n📦 Select a Worker to delete from your Cloudflare account:\n")
            workers.forEach((w, idx) => {
              const modified = w.modified_on ? ` (modified: ${w.modified_on.slice(0, 10)})` : ""
              console.log(`   [${idx + 1}] ${w.id}${modified}`)
            })
            console.log("")

            const rl = readline.createInterface({ input: stdin, output: stdout })
            const answer = await rl.question(
              `Enter number (1-${workers.length}) or Worker name [q to cancel]: `,
            )
            rl.close()

            const trimmed = answer.trim()
            if (!trimmed || trimmed.toLowerCase() === "q") {
              console.log("🚫 [flare] Operation cancelled.\n")
              return
            }

            const num = parseInt(trimmed, 10)
            if (!isNaN(num) && num >= 1 && num <= workers.length) {
              workerName = workers[num - 1].id
            } else {
              workerName = trimmed
            }
          }
        }
      } catch {}
    }

    // Fallback: check environment variable
    if (!workerName) {
      workerName = process.env.FLARE_WORKER_NAME || process.env.WORKER_NAME
    }

    // Fallback: prompt for text input if still empty
    if (!workerName && stdin.isTTY) {
      const rl = readline.createInterface({ input: stdin, output: stdout })
      const answer = await rl.question("🗑️  [flare] Enter the name of the Worker to delete: ")
      rl.close()
      workerName = answer.trim()
    }

    if (!workerName) {
      console.error("\n❌ [flare] Worker name is required.")
      console.error("   Usage: nf delete <worker-name> [options]")
      console.error("   Example: nf delete flare-starter\n")
      process.exit(1)
    }

    // Interactive confirmation unless --yes or --force is supplied
    if (!args.yes && !args.force && !args.dryRun) {
      if (stdin.isTTY) {
        const rl = readline.createInterface({ input: stdin, output: stdout })
        const answer = await rl.question(
          `\n⚠️  [flare] Are you sure you want to permanently delete Worker "${workerName}" from Cloudflare? (y/N): `,
        )
        rl.close()
        const confirmed = answer.trim().toLowerCase()
        if (confirmed !== "y" && confirmed !== "yes") {
          console.log("🚫 [flare] Deletion cancelled.\n")
          return
        }
      }
    }

    if (args.dryRun) {
      console.log(`\n🔍 [flare] Dry-run completed. Worker "${workerName}" was not deleted.\n`)
      return
    }

    console.log(`\n🗑️  [flare] Deleting Worker "${workerName}" from Cloudflare...`)

    // Attempt direct Cloudflare REST API deletion (fast, zero TTY locking)
    if (auth) {
      try {
        await deleteCloudflareWorker(auth, workerName)
        console.log(`\n✅ [flare] Successfully deleted Worker "${workerName}" from Cloudflare!\n`)
        return
      } catch {
        // If API fails (e.g. scope missing), fall back to wrangler
      }
    }

    // Fallback: use wrangler with --force so it NEVER triggers an interactive prompt
    await ensurePackage("wrangler", {
      cwd,
      purpose: "deleting Cloudflare Worker",
    })
    const wrangler = getWranglerBin(cwd)

    const wranglerArgs = ["delete", workerName, "--force"]
    if (args.env) {
      wranglerArgs.push("--env", args.env)
    }

    const result = spawnBinSync(wrangler, wranglerArgs, {
      cwd,
      stdio: "inherit",
      env: process.env,
    })

    if (result.status !== 0) {
      console.error(`\n❌ [flare] Failed to delete Worker "${workerName}".`)
      process.exit(result.status ?? 1)
    }

    console.log(`\n✅ [flare] Successfully deleted Worker "${workerName}" from Cloudflare!\n`)
  },
})
