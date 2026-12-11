import type { NitroApp } from "nitro/types"

import "#flare/agents-registry"

/**
 * Nitro server plugin for NuxtFlare Agents. Automatically imports and registers all discovered
 * `server/agents/*.ts` definition modules into the in-memory agent runtime registry on startup.
 */
export default function (_nitroApp?: NitroApp) {}
