import { spawnSync, type SpawnSyncOptions, type SpawnSyncReturns } from "node:child_process"
import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import { stdin, stdout } from "node:process"
import readline from "node:readline/promises"
import { fileURLToPath } from "node:url"

import { dirname, resolve } from "pathe"

/**
 * Safe cross-platform spawnSync that avoids DEP0190 (Node v24+) by never using `shell: true` with
 * an args array. On Windows, .cmd/.bat files are dispatched through `cmd.exe /d /s /c` explicitly
 * so they can still run without a shell.
 */
export function spawnBinSync(
  bin: string,
  args: string[],
  options: Omit<SpawnSyncOptions, "shell"> = {},
): SpawnSyncReturns<any> {
  const isWindows = process.platform === "win32"
  const env = {
    ...process.env,
    ...options.env,
    WRANGLER_HIDE_BANNER: "true",
  }

  if (isWindows && (bin.endsWith(".cmd") || bin.endsWith(".bat"))) {
    const cmd = process.env.ComSpec || "cmd.exe"
    return spawnSync(cmd, ["/d", "/s", "/c", bin, ...args], {
      ...options,
      env,
      shell: false,
    } as any)
  }
  return spawnSync(bin, args, { ...options, env, shell: false } as any)
}

/**
 * Checks if a package is installed in the target project directory (or optionally bundled by
 * flare).
 */
export function isPackageInstalled(
  packageName: string,
  cwd: string = process.cwd(),
  options: { localOnly?: boolean } = {},
): boolean {
  // 1. Direct node_modules check (supports local and monorepo root)
  const localDir = resolve(cwd, "node_modules", packageName)
  const rootDir = resolve(cwd, "../node_modules", packageName)
  if (existsSync(localDir) || existsSync(rootDir)) {
    return true
  }

  // 2. Node module resolution check in target project
  try {
    const req = createRequire(resolve(cwd, "package.json"))
    req.resolve(packageName)
    return true
  } catch {
    if (options.localOnly) return false
    // 3. Fallback to flare's own dependencies
    try {
      const selfReq = createRequire(import.meta.url)
      selfReq.resolve(packageName)
      return true
    } catch {
      return false
    }
  }
}

/** Checks if a binary exists in node_modules/.bin (in cwd, parent, or flare tree). */
export function resolveBinaryPath(binName: string, cwd: string = process.cwd()): string | null {
  const isWindows = process.platform === "win32"
  const actualBin = isWindows ? `${binName}.cmd` : binName

  const localBin = resolve(cwd, "node_modules/.bin", actualBin)
  if (existsSync(localBin)) return localBin

  const rootBin = resolve(cwd, "../node_modules/.bin", actualBin)
  if (existsSync(rootBin)) return rootBin

  // Search upwards from import.meta.url for node_modules/.bin
  try {
    let currentDir = dirname(fileURLToPath(import.meta.url))
    while (currentDir !== dirname(currentDir)) {
      const binCandidate = resolve(currentDir, "node_modules/.bin", actualBin)
      if (existsSync(binCandidate)) {
        return binCandidate
      }
      currentDir = dirname(currentDir)
    }
  } catch {}

  return null
}

/** Prompts the user interactively in the terminal to confirm package installation. */
export async function confirmInstall(packageName: string, purpose: string): Promise<boolean> {
  if (
    !stdin.isTTY ||
    (stdin as { isRaw?: boolean }).isRaw ||
    process.env.npm_lifecycle_event === "postinstall"
  ) {
    return false
  }

  const rl = readline.createInterface({ input: stdin, output: stdout })
  try {
    const answer = await rl.question(
      `\n📦 [flare] "${packageName}" is required for ${purpose}.\n   Would you like to install it now? (Y/n): `,
    )
    return answer.trim().toLowerCase() !== "n"
  } finally {
    rl.close()
  }
}

/** Formats a package-manager-appropriate `add` command for the project at `cwd` using `nypm`. */
export async function formatAddCommand(
  packageName: string,
  options: { cwd?: string; dev?: boolean } = {},
): Promise<string> {
  const cwd = options.cwd || process.cwd()
  try {
    const { detectPackageManager, addDependencyCommand } = await import("nypm")
    const pm = await detectPackageManager(cwd)
    if (pm) {
      return addDependencyCommand(pm.name, packageName, { dev: options.dev })
    }
  } catch {}
  return `npm install ${options.dev ? "-D " : ""}${packageName}`
}

/** Formats a package-manager-appropriate `dlx`/`npx` command for the project at `cwd` using `nypm`. */
export async function formatDlxCommand(
  command: string,
  args: string[] = [],
  options: { cwd?: string } = {},
): Promise<string> {
  const cwd = options.cwd || process.cwd()
  const fullCmd = args.length > 0 ? `${command} ${args.join(" ")}` : command
  try {
    const { detectPackageManager, dlxCommand } = await import("nypm")
    const pm = await detectPackageManager(cwd)
    if (pm) {
      return dlxCommand(pm.name, fullCmd)
    }
  } catch {}
  return `npx ${fullCmd}`
}

/**
 * Ensures a required dependency is installed in the user's project. If missing, prompts the user to
 * install it via their detected package manager (`nypm`).
 */
export async function ensurePackage(
  packageName: string,
  options: {
    cwd?: string
    dev?: boolean
    purpose?: string
    autoInstall?: boolean
  } = {},
): Promise<boolean> {
  const cwd = options?.cwd || process.cwd()
  const purpose = options?.purpose || "this operation"

  if (isPackageInstalled(packageName, cwd)) {
    return true
  }

  if (process.env.npm_lifecycle_event === "postinstall") {
    const addCmd = await formatAddCommand(packageName, { cwd, dev: options.dev })
    console.warn(
      `\n⚠️  [flare] Missing optional dependency "${packageName}" for ${purpose}. Run: ${addCmd}`,
    )
    return false
  }

  const confirmed = options.autoInstall ? true : await confirmInstall(packageName, purpose)
  if (!confirmed) {
    const addCmd = await formatAddCommand(packageName, { cwd, dev: options.dev })
    console.error(
      `\n❌ [flare] Missing dependency: "${packageName}". Please install it manually:\n` +
        `   ${addCmd}\n`,
    )
    return false
  }

  console.log(`\n⚡ [flare] Installing ${packageName}...`)
  try {
    const { addDependency } = await import("nypm")
    await addDependency(packageName, {
      cwd,
      dev: options.dev ?? true,
      silent: false,
    })
    console.log(`✅ [flare] Successfully installed ${packageName}!\n`)
    return true
  } catch (err: any) {
    console.error(`❌ [flare] Failed to install ${packageName}:`, err?.message || err)
    return false
  }
}
