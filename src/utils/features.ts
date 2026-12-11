import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

import type { useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { isPackageInstalled } from "./pkg"

export interface FeatureDefinition {
  description: string
  dependencies: Record<string, string>
  devDependencies?: Record<string, string>
}

/**
 * Pinned package versions tested and supported by this release of flare. Used by `nf add <feature>`
 * so users get exact compatible versions in their package.json.
 */
export const FEATURE_DEPS = {
  shiki: {
    description: "Syntax highlighting for code blocks (shiki)",
    dependencies: {
      shiki: "4.6.1",
    },
  },
  editor: {
    description: "Rich-text editor (@tiptap/vue-3, @tiptap/starter-kit, tables, text-align)",
    dependencies: {
      "@tiptap/core": "^3.35.2",
      "@tiptap/pm": "^3.35.2",
      "@tiptap/starter-kit": "^3.35.2",
      "@tiptap/vue-3": "^3.35.2",
      "@tiptap/extension-text-align": "^3.35.2",
      "@tiptap/extension-table": "^3.35.2",
      "@tiptap/extension-table-row": "^3.35.2",
      "@tiptap/extension-table-header": "^3.35.2",
      "@tiptap/extension-table-cell": "^3.35.2",
    },
  },
  drizzle: {
    description: "Drizzle ORM, Drizzle Kit, and Drizzle Seed",
    dependencies: {
      "drizzle-orm": "1.0.0-rc.6",
    },
    devDependencies: {
      "drizzle-kit": "1.0.0-rc.6",
      "drizzle-seed": "1.0.0-rc.5",
    },
  },
  webauthn: {
    description: "Passkey / WebAuthn server support",
    dependencies: {
      "@simplewebauthn/server": "^14.2.0",
    },
  },
  browser: {
    description: "Cloudflare Browser Rendering (@cloudflare/puppeteer)",
    dependencies: {
      "@cloudflare/puppeteer": "^2.0.1",
    },
  },
  fate: {
    description: "Normalized data-fetching client (@nkzw/fate, vue-fate)",
    dependencies: {
      "@nkzw/fate": "^2.2.6",
      "vue-fate": "^2.2.6",
    },
  },
  postgres: {
    description: "PostgreSQL / Hyperdrive driver",
    dependencies: {
      postgres: "^4.3.0",
    },
  },
} as const satisfies Record<string, FeatureDefinition>

export type FeatureName = keyof typeof FEATURE_DEPS

export interface ResolvedInstallSpecs {
  label: string
  dependencies: string[]
  devDependencies: string[]
}

/** Returns all supported feature names for `nf add`. */
export function getFeatureNames(): FeatureName[] {
  return Object.keys(FEATURE_DEPS) as FeatureName[]
}

function toVersionedSpecs(pkgMap: Record<string, string> | undefined): string[] {
  if (!pkgMap) return []
  return Object.entries(pkgMap).map(([name, version]) => `${name}@${version}`)
}

/**
 * Resolves a feature name (e.g. `drizzle`) or a known pinned package name (e.g. `drizzle-orm`) into
 * exact `pkg@version` install specs. Returns `null` if unknown.
 */
export function resolveFeatureInstall(target: string): ResolvedInstallSpecs | null {
  const key = target.trim().toLowerCase()
  if (key in FEATURE_DEPS) {
    const def: FeatureDefinition = FEATURE_DEPS[key as FeatureName]
    return {
      label: key,
      dependencies: toVersionedSpecs(def.dependencies),
      devDependencies: toVersionedSpecs(def.devDependencies),
    }
  }

  for (const def of Object.values(FEATURE_DEPS) as FeatureDefinition[]) {
    if (key in def.dependencies) {
      return {
        label: target,
        dependencies: [`${key}@${def.dependencies[key]}`],
        devDependencies: [],
      }
    }
    if (def.devDependencies && key in def.devDependencies) {
      return {
        label: target,
        dependencies: [],
        devDependencies: [`${key}@${def.devDependencies[key]}`],
      }
    }
  }

  return null
}

function getEnabledFeatureNames(options: FlareOptions): FeatureName[] {
  const enabled: FeatureName[] = []
  if (options.db || options.d1) enabled.push("drizzle")
  if (options.fate) enabled.push("fate")
  if (options.browser) enabled.push("browser")
  if (
    typeof options.auth === "object" &&
    options.auth &&
    (options.auth.webauthn || options.auth.webAuthn)
  ) {
    enabled.push("webauthn")
  }
  if (options.hyperdrive) enabled.push("postgres")
  return enabled
}

/**
 * Dev-only safety net: installs missing pinned dependencies for enabled features using
 * `@nuxt/kit`'s `useTerminal()` and `nypm`, skipping CI, tests, and `postinstall`.
 */
export async function ensureEnabledFeatures(
  options: FlareOptions,
  nuxt: Nuxt,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (!nuxt.options.dev) return
  if (
    process.env.npm_lifecycle_event === "postinstall" ||
    process.env.CI ||
    process.env.VITEST ||
    (nuxt.options as any).test
  ) {
    return
  }

  const rootDir = nuxt.options.rootDir
  const missingFeatures: FeatureName[] = []
  const deps: string[] = []
  const devDeps: string[] = []

  for (const feature of getEnabledFeatureNames(options)) {
    const def: FeatureDefinition = FEATURE_DEPS[feature]
    const requiredPkgs = Object.keys(def.dependencies)
    if (requiredPkgs.some((pkg) => !isPackageInstalled(pkg, rootDir, { localOnly: true }))) {
      missingFeatures.push(feature)
      deps.push(...toVersionedSpecs(def.dependencies))
      devDeps.push(...toVersionedSpecs(def.devDependencies))
    }
  }

  if (missingFeatures.length === 0) return

  if (options.autoInstall !== true) {
    logger.warn(
      `[flare] Missing optional dependencies for ${missingFeatures.join(", ")}. ` +
        `Run \`nf add ${missingFeatures.join(" ")}\` (or set \`flare: { autoInstall: true }\`).`,
    )
    return
  }

  const uniqueDeps = [...new Set(deps)]
  const uniqueDevDeps = [...new Set(devDeps)]
  const allSpecs = [...uniqueDeps, ...uniqueDevDeps]

  const { useTerminal } = await import("@nuxt/kit")
  const terminal = useTerminal()
  const task = terminal.startTask(
    `[flare] Installing pinned dependencies for ${missingFeatures.join(", ")}...`,
  )

  try {
    const { addDependency } = await import("nypm")
    if (uniqueDeps.length > 0) {
      await addDependency(uniqueDeps, { cwd: rootDir, dev: false, silent: true })
    }
    if (uniqueDevDeps.length > 0) {
      await addDependency(uniqueDevDeps, { cwd: rootDir, dev: true, silent: true })
    }
    task.stop(`[flare] Installed ${allSpecs.join(", ")}`)
  } catch (err: any) {
    task.stop(undefined, "failure")
    logger.warn(
      `[flare] Could not auto-install dependencies for ${missingFeatures.join(", ")}: ${err?.message || err}\n` +
        `  Run: nf add ${missingFeatures.join(" ")}`,
    )
  }
}

export interface OutdatedFeatureDep {
  name: string
  current: string
  target: string
  isDev: boolean
}

/**
 * Scans `package.json` in `rootDir` for any installed `FEATURE_DEPS` packages whose version differs
 * from the pinned version in this release of `flare`.
 */
export function findOutdatedFeatureDeps(rootDir: string): OutdatedFeatureDep[] {
  const pkgPath = resolve(rootDir, "package.json")
  if (!existsSync(pkgPath)) return []

  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
  try {
    pkg = JSON.parse(readFileSync(pkgPath, "utf-8"))
  } catch {
    return []
  }

  const seen = new Set<string>()
  const outdated: OutdatedFeatureDep[] = []

  for (const def of Object.values(FEATURE_DEPS) as FeatureDefinition[]) {
    for (const [name, target] of Object.entries(def.dependencies)) {
      if (seen.has(name)) continue
      seen.add(name)
      const current = pkg.dependencies?.[name] ?? pkg.devDependencies?.[name]
      if (current && current !== target) {
        outdated.push({
          name,
          current,
          target,
          isDev: !pkg.dependencies?.[name] && Boolean(pkg.devDependencies?.[name]),
        })
      }
    }
    for (const [name, target] of Object.entries(def.devDependencies ?? {})) {
      if (seen.has(name)) continue
      seen.add(name)
      const current = pkg.devDependencies?.[name] ?? pkg.dependencies?.[name]
      if (current && current !== target) {
        outdated.push({
          name,
          current,
          target,
          isDev: !pkg.dependencies?.[name],
        })
      }
    }
  }

  return outdated
}
