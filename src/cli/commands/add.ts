import { defineCommand } from "citty"
import { resolve } from "pathe"

import { FEATURE_DEPS, getFeatureNames, resolveFeatureInstall } from "../../utils/features.js"

function printAvailableFeatures() {
  console.log("\n📦 Available flare features:\n")
  for (const name of getFeatureNames()) {
    const def = FEATURE_DEPS[name]
    const pkgs = [
      ...Object.entries(def.dependencies),
      ...Object.entries("devDependencies" in def ? def.devDependencies : {}),
    ]
      .map(([pkg, ver]) => `${pkg}@${ver}`)
      .join(", ")
    console.log(`  ${name.padEnd(10)} ${def.description}`)
    console.log(`  ${"".padEnd(10)} (${pkgs})\n`)
  }
  console.log("Usage: nf add <feature> [feature...]\n")
}

export const addCommand = defineCommand({
  meta: {
    name: "add",
    description: "Install pinned dependencies for a flare feature (e.g. drizzle, webauthn, fate)",
  },
  args: {
    feature: {
      type: "positional",
      description: "Feature or package name to install (omit or pass --list to see all)",
      required: false,
    },
    list: {
      type: "boolean",
      alias: "l",
      description: "List available features and their pinned versions",
      default: false,
    },
    cwd: {
      type: "string",
      description: "Working directory",
      default: ".",
    },
  },
  async run({ args }) {
    if (args.list || !args.feature) {
      printAvailableFeatures()
      return
    }

    const targets = args._.length > 0 ? args._ : [args.feature]
    const deps: string[] = []
    const devDeps: string[] = []
    const unknown: string[] = []

    for (const target of targets) {
      const resolved = resolveFeatureInstall(target)
      if (!resolved) {
        unknown.push(target)
        continue
      }
      deps.push(...resolved.dependencies)
      devDeps.push(...resolved.devDependencies)
    }

    if (unknown.length > 0) {
      console.error(`\n❌ [flare] Unknown feature(s): ${unknown.join(", ")}`)
      printAvailableFeatures()
      process.exit(1)
    }

    const cwd = resolve(process.cwd(), args.cwd)
    const { addDependency } = await import("nypm")

    if (deps.length > 0) {
      console.log(`\n📦 [flare] Installing dependencies: ${deps.join(" ")}`)
      await addDependency(deps, { cwd, dev: false, silent: false })
    }

    if (devDeps.length > 0) {
      console.log(`\n📦 [flare] Installing devDependencies: ${devDeps.join(" ")}`)
      await addDependency(devDeps, { cwd, dev: true, silent: false })
    }

    console.log("\n✅ [flare] Done! Pinned versions added to package.json.\n")
  },
})
