import { randomBytes } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"

import { loadNuxtConfig } from "@nuxt/kit"
import { defineCommand } from "citty"
import { join, resolve } from "pathe"

import { version } from "../../../package.json" with { type: "json" }
import { buildNuxtFlareManifest } from "../../utils/manifest.js"

const inspect = defineCommand({
  meta: {
    name: "inspect",
    description:
      "Inspect enabled NuxtFlare features, expected bindings, and secrets for NuxtFlare Cloud",
  },
  args: {
    cwd: { type: "string", description: "Project root directory", default: "." },
    json: { type: "boolean", description: "Output raw manifest JSON", default: false },
  },
  async run({ args }) {
    const cwd = resolve(args.cwd)
    const nuxtConfig = await loadNuxtConfig({ cwd }).catch(() => ({}))
    const flareOpts = ((nuxtConfig as any).flare || {}) as Record<string, any>
    const manifest = buildNuxtFlareManifest(flareOpts, version)

    if (args.json) {
      console.log(JSON.stringify(manifest, null, 2))
      return
    }

    const enabled = Object.entries(manifest.features)
      .filter(([, on]) => on)
      .map(([k]) => k)

    console.log(`\nNuxtFlare Cloud Manifest (v${manifest.flareVersion})`)
    console.log(`Enabled features (${enabled.length}): ${enabled.join(", ") || "none"}`)

    if (manifest.expectedBindings.length > 0) {
      console.log("\nExpected Cloudflare Bindings:")
      for (const b of manifest.expectedBindings) {
        console.log(`  - ${b.name} (${b.type}) [${b.feature}]${b.required ? " *required" : ""}`)
      }
    }

    if (manifest.expectedSecrets.length > 0) {
      console.log("\nExpected Secrets:")
      for (const s of manifest.expectedSecrets) {
        console.log(`  - ${s.key} [${s.feature}] — ${s.description}`)
      }
    }

    const envPath = join(cwd, ".env")
    const hasCloudSecret =
      Boolean(process.env.FLARE_CLOUD_SECRET) ||
      (existsSync(envPath) && readFileSync(envPath, "utf8").includes("FLARE_CLOUD_SECRET="))

    console.log(
      `\nFLARE_CLOUD_SECRET: ${hasCloudSecret ? "detected locally" : "not set (use NuxtFlare Cloud -> Connect Runtime or 'nf cloud keygen')"}`,
    )
    console.log("")
  },
})

const keygen = defineCommand({
  meta: {
    name: "keygen",
    description: "Generate a cryptographically random FLARE_CLOUD_SECRET token",
  },
  run() {
    const token = `qpc_${randomBytes(32).toString("hex")}`
    console.log(`\nFLARE_CLOUD_SECRET=${token}\n`)
    console.log(
      "Add this to your Worker secrets via `nf secret push` or NuxtFlare Cloud -> Connect Runtime.",
    )
  },
})

export const cloud = defineCommand({
  meta: {
    name: "cloud",
    description: "NuxtFlare Cloud inspection and runtime bridge utilities",
  },
  subCommands: {
    inspect,
    keygen,
  },
})
