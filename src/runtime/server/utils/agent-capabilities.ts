import type {
  AgentBudget,
  AgentCapability,
  AgentCapabilityMode,
  AgentChannel,
  AgentDefinition,
  AgentTool,
  BotContext,
  BotProvider,
} from "../../../types/ai"

export interface CapabilityScopeOptions {
  /** Permission mode for the agent. @default "read" */
  mode?: AgentCapabilityMode
  /** Optional key/path prefix enforced on all reads and writes. */
  prefix?: string
  /** Optional Cloudflare binding name override. */
  binding?: string
}

export interface DbCapabilityOptions {
  /** Permission mode for the agent. @default "read" */
  mode?: AgentCapabilityMode
  /** Optional allowlist of table names the agent may inspect or query. */
  tables?: string[]
}

export interface ChannelOptions {
  /** Optional event names to filter (e.g. `["pull_request.opened"]`). */
  events?: string[]
  /** Optional env var name holding the provider signing secret. */
  secretEnv?: string
  /** Optional custom channel handler. */
  handler?: (ctx: BotContext) => Promise<any> | any
}

function assertPrefix(key: string, prefix?: string): string {
  if (!prefix) return key
  if (!key.startsWith(prefix)) {
    throw new Error(`[flare.agents] Access denied: key "${key}" is outside prefix "${prefix}".`)
  }
  return key
}

/**
 * Exposes read-only (or read/write) Cloudflare KV tools to an agent, optionally restricted to a key
 * prefix.
 */
export function kvCapability(options: CapabilityScopeOptions = {}): AgentCapability {
  const mode: AgentCapabilityMode = options.mode ?? "read"
  const prefix = options.prefix
  const tools: Record<string, AgentTool> = {
    kv_get: {
      description: prefix
        ? `Read a value from KV under prefix "${prefix}".`
        : "Read a value from KV by key.",
      parameters: { key: { type: "string" } },
      async execute({ key }: { key: string }, context?: any) {
        const scopedKey = assertPrefix(key, prefix)
        const kvClient = context?.kv
        if (!kvClient?.get) throw new Error("[flare.agents] KV client unavailable in context.")
        return await kvClient.get(scopedKey)
      },
    },
  }

  if (mode === "write") {
    tools.kv_set = {
      description: prefix
        ? `Write a value to KV under prefix "${prefix}".`
        : "Write a value to KV by key.",
      parameters: { key: { type: "string" }, value: { type: "string" }, ttl: { type: "number" } },
      async execute(
        { key, value, ttl }: { key: string; value: string; ttl?: number },
        context?: any,
      ) {
        const scopedKey = assertPrefix(key, prefix)
        const kvClient = context?.kv
        if (!kvClient?.set) throw new Error("[flare.agents] KV client unavailable in context.")
        await kvClient.set(scopedKey, value, ttl ? { ttl } : undefined)
        return { ok: true, key: scopedKey }
      },
    }
    tools.kv_delete = {
      description: prefix
        ? `Delete a key from KV under prefix "${prefix}".`
        : "Delete a key from KV.",
      parameters: { key: { type: "string" } },
      async execute({ key }: { key: string }, context?: any) {
        const scopedKey = assertPrefix(key, prefix)
        const kvClient = context?.kv
        if (!kvClient?.delete) throw new Error("[flare.agents] KV client unavailable in context.")
        await kvClient.delete(scopedKey)
        return { ok: true, key: scopedKey }
      },
    }
  }

  return { id: "kv", mode, scope: prefix, tools }
}

/**
 * Exposes read-only (or read/write) Cloudflare R2 blob tools to an agent, optionally restricted to
 * a pathname prefix.
 */
export function blobCapability(options: CapabilityScopeOptions = {}): AgentCapability {
  const mode: AgentCapabilityMode = options.mode ?? "read"
  const prefix = options.prefix
  const tools: Record<string, AgentTool> = {
    blob_list: {
      description: prefix
        ? `List R2 objects under prefix "${prefix}".`
        : "List R2 objects by optional prefix.",
      parameters: { prefix: { type: "string" } },
      async execute({ prefix: reqPrefix }: { prefix?: string }, context?: any) {
        const effectivePrefix = prefix
          ? assertPrefix(reqPrefix ?? prefix, prefix)
          : (reqPrefix ?? "")
        const blobClient = context?.blob
        if (!blobClient?.list) throw new Error("[flare.agents] Blob client unavailable in context.")
        return await blobClient.list({ prefix: effectivePrefix })
      },
    },
    blob_get: {
      description: prefix
        ? `Read an R2 object under prefix "${prefix}".`
        : "Read an R2 object by pathname.",
      parameters: { pathname: { type: "string" } },
      async execute({ pathname }: { pathname: string }, context?: any) {
        const scopedPath = assertPrefix(pathname, prefix)
        const blobClient = context?.blob
        if (!blobClient?.get) throw new Error("[flare.agents] Blob client unavailable in context.")
        return await blobClient.get(scopedPath)
      },
    },
  }

  if (mode === "write") {
    tools.blob_delete = {
      description: prefix
        ? `Delete an R2 object under prefix "${prefix}".`
        : "Delete an R2 object by pathname.",
      parameters: { pathname: { type: "string" } },
      async execute({ pathname }: { pathname: string }, context?: any) {
        const scopedPath = assertPrefix(pathname, prefix)
        const blobClient = context?.blob
        if (!blobClient?.del && !blobClient?.delete) {
          throw new Error("[flare.agents] Blob client unavailable in context.")
        }
        if (blobClient.del) await blobClient.del(scopedPath)
        else await blobClient.delete(scopedPath)
        return { ok: true, pathname: scopedPath }
      },
    }
  }

  return { id: "blob", mode, scope: prefix, tools }
}

/** Declares a scoped database capability (read or write) with an optional table allowlist. */
export function dbCapability(options: DbCapabilityOptions = {}): AgentCapability {
  const mode: AgentCapabilityMode = options.mode ?? "read"
  const allowedTables = options.tables ? new Set(options.tables) : null
  return {
    id: "db",
    mode,
    scope: options.tables,
    tools: {
      db_tables: {
        description: "List database tables this agent is permitted to access.",
        parameters: {},
        execute: () => ({
          mode,
          tables: allowedTables ? Array.from(allowedTables) : "*",
        }),
      },
    },
  }
}

/** Declares a Cloudflare Browser Rendering capability for an agent. */
export function browserCapability(): AgentCapability {
  return {
    id: "browser",
    mode: "read",
    tools: {
      browser_screenshot: {
        description: "Capture a screenshot of a public URL via Cloudflare Browser Rendering.",
        parameters: { url: { type: "string" } },
        async execute({ url }: { url: string }, context?: any) {
          const browserClient = context?.browser
          if (!browserClient?.screenshot) {
            throw new Error("[flare.agents] Browser client unavailable in context.")
          }
          return await browserClient.screenshot(url)
        },
      },
    },
  }
}

function makeChannel(provider: BotProvider, options: ChannelOptions = {}): AgentChannel {
  return {
    provider,
    events: options.events,
    secretEnv: options.secretEnv,
    handler: options.handler,
  }
}

export const githubChannel = (options?: ChannelOptions): AgentChannel =>
  makeChannel("github", options)
export const telegramChannel = (options?: ChannelOptions): AgentChannel =>
  makeChannel("telegram", options)
export const slackChannel = (options?: ChannelOptions): AgentChannel =>
  makeChannel("slack", options)
export const discordChannel = (options?: ChannelOptions): AgentChannel =>
  makeChannel("discord", options)

/**
 * Merges an agent's explicit `tools` (array or record) with all tools exposed by its declarative
 * `capabilities`.
 */
export function resolveAgentTools(
  definition: Pick<AgentDefinition, "tools" | "capabilities">,
): Record<string, AgentTool> {
  const merged: Record<string, AgentTool> = {}

  if (Array.isArray(definition.tools)) {
    for (const tool of definition.tools) {
      if (tool.name) merged[tool.name] = tool
    }
  } else if (definition.tools) {
    Object.assign(merged, definition.tools)
  }

  for (const cap of definition.capabilities ?? []) {
    Object.assign(merged, cap.tools)
  }

  return merged
}

/** Evaluates whether an agent invocation is still within its configured `budget`. */
export function checkAgentBudget(
  budget: AgentBudget | undefined,
  usage: { steps?: number; totalTokens?: number; outputTokens?: number },
): { allowed: boolean; reason?: string } {
  if (!budget) return { allowed: true }

  if (budget.maxSteps !== undefined && usage.steps !== undefined && usage.steps > budget.maxSteps) {
    return {
      allowed: false,
      reason: `Agent step budget exceeded (${usage.steps}/${budget.maxSteps}).`,
    }
  }

  if (
    budget.maxTotalTokens !== undefined &&
    usage.totalTokens !== undefined &&
    usage.totalTokens > budget.maxTotalTokens
  ) {
    return {
      allowed: false,
      reason: `Agent total token budget exceeded (${usage.totalTokens}/${budget.maxTotalTokens}).`,
    }
  }

  if (
    budget.maxOutputTokens !== undefined &&
    usage.outputTokens !== undefined &&
    usage.outputTokens > budget.maxOutputTokens
  ) {
    return {
      allowed: false,
      reason: `Agent output token budget exceeded (${usage.outputTokens}/${budget.maxOutputTokens}).`,
    }
  }

  return { allowed: true }
}
