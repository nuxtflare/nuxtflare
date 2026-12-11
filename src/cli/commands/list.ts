import { defineCommand } from "citty"
import { resolve } from "pathe"

import { getCloudflareAuth, listCloudflareWorkers } from "../../utils/cloudflare-api.js"
import { loadDotEnv } from "../utils.js"

export const listCommand = defineCommand({
  meta: {
    name: "list",
    description: "List all deployed Worker services in your Cloudflare account",
  },
  args: {
    json: {
      type: "boolean",
      description: "Output in JSON format",
      default: false,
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
    if (!auth) {
      console.error("\n❌ [flare] Not authenticated with Cloudflare.")
      console.error("   Run `nf login` to authenticate or set CLOUDFLARE_API_TOKEN in .env\n")
      process.exit(1)
    }

    console.log("🔍 [flare] Fetching deployed Workers from Cloudflare...\n")

    try {
      const workers = await listCloudflareWorkers(auth)

      if (args.json) {
        console.log(JSON.stringify(workers, null, 2))
        return
      }

      if (workers.length === 0) {
        console.log("ℹ️  No Workers found in this Cloudflare account.\n")
        return
      }

      const tableData = workers.map((w) => ({
        "Worker Name": w.id,
        Created: w.created_on ? w.created_on.slice(0, 19).replace("T", " ") : "-",
        "Last Modified": w.modified_on ? w.modified_on.slice(0, 19).replace("T", " ") : "-",
        Assets: w.has_assets ? "Yes" : "No",
      }))

      console.table(tableData)
      console.log(`\n📦 Total Workers: ${workers.length}`)
      console.log(
        "💡 Tip: Run `nf delete <worker-name>` or simply `nf delete` to interactively select and delete.\n",
      )
    } catch (err: any) {
      console.error(`\n❌ [flare] ${err?.message || err}\n`)
      process.exit(1)
    }
  },
})
