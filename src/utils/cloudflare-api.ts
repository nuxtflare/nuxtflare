import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"

import { join } from "pathe"

import { resolveBinaryPath } from "./pkg.js"

export interface CloudflareAuth {
  token: string
  accountId: string
}

export interface WorkerScriptItem {
  id: string
  created_on: string
  modified_on: string
  has_assets?: boolean
  handlers?: string[]
}

function findWranglerDefaultToml(): string | null {
  const candidates = [
    join(homedir(), "AppData", "Roaming", "xdg.config", ".wrangler", "config", "default.toml"),
    join(homedir(), ".config", ".wrangler", "config", "default.toml"),
    join(homedir(), ".wrangler", "config", "default.toml"),
    join(homedir(), ".wrangler", "config.toml"),
  ]

  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

function parseOAuthTokenFromToml(filePath: string): string | null {
  try {
    const raw = readFileSync(filePath, "utf8")
    const match = raw.match(/oauth_token\s*=\s*"([^"]+)"/)
    return match ? match[1] : null
  } catch {
    return null
  }
}

export async function getCloudflareAuth(
  cwd: string = process.cwd(),
): Promise<CloudflareAuth | null> {
  let token: string | undefined | null = process.env.CLOUDFLARE_API_TOKEN
  let accountId: string | undefined | null = process.env.CLOUDFLARE_ACCOUNT_ID

  // If not in env, check Wrangler OAuth config
  if (!token) {
    const tomlPath = findWranglerDefaultToml()
    if (tomlPath) {
      token = parseOAuthTokenFromToml(tomlPath)
    }
  }

  if (!token) {
    return null
  }

  // If accountId is not set, fetch it via /accounts endpoint
  if (!accountId) {
    try {
      let res = await fetch("https://api.cloudflare.com/client/v4/accounts", {
        headers: { Authorization: `Bearer ${token}` },
      })

      // If token expired (401), trigger wrangler whoami to refresh it, then retry
      if (res.status === 401) {
        const wrangler =
          resolveBinaryPath("wrangler", cwd) ||
          (process.platform === "win32" ? "wrangler.cmd" : "wrangler")
        spawnSync(wrangler, ["whoami"], {
          cwd,
          stdio: "ignore",
          shell: process.platform === "win32",
        })
        const tomlPath = findWranglerDefaultToml()
        if (tomlPath) {
          const freshToken = parseOAuthTokenFromToml(tomlPath)
          if (freshToken) {
            token = freshToken
            res = await fetch("https://api.cloudflare.com/client/v4/accounts", {
              headers: { Authorization: `Bearer ${token}` },
            })
          }
        }
      }

      if (res.ok) {
        const data = (await res.json()) as any
        if (data.result && data.result.length > 0) {
          accountId = data.result[0].id
        }
      }
    } catch {}
  }

  if (!token || !accountId) return null

  return { token, accountId }
}

export async function listCloudflareWorkers(auth: CloudflareAuth): Promise<WorkerScriptItem[]> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${auth.accountId}/workers/scripts`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${auth.token}` },
  })

  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`Failed to list Cloudflare Workers (HTTP ${res.status}): ${errText}`)
  }

  const data = (await res.json()) as { success: boolean; result: WorkerScriptItem[] }
  return data.result || []
}

export async function deleteCloudflareWorker(
  auth: CloudflareAuth,
  workerName: string,
): Promise<boolean> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${auth.accountId}/workers/scripts/${encodeURIComponent(workerName)}?force=true`
  const res = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${auth.token}` },
  })

  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`Failed to delete Cloudflare Worker (HTTP ${res.status}): ${errText}`)
  }

  const data = (await res.json()) as { success: boolean }
  return data.success === true
}
