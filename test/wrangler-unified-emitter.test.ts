import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test"

vi.mock("#flare/auth/schema", () => ({}))
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

vi.mock("@nuxt/kit", async (importOriginal) => {
  const mod = await importOriginal<any>()
  return {
    ...mod,
    addNitroPlugin: vi.fn(),
    hasNuxtModule: vi.fn(() => false),
  }
})

import { setupNitro } from "../src/core/nitro"
import {
  createWranglerConfig,
  buildDevWranglerConfig,
  generateDevWranglerConfig,
  resolveProjectName,
} from "../src/dev/wrangler"

describe("Unified Wrangler Emitter & Nitro Alignment", () => {
  const origEnv = { ...process.env }

  beforeEach(() => {
    process.env = { ...origEnv }
  })

  afterEach(() => {
    process.env = { ...origEnv }
  })

  function makeMockNuxt(opts: Record<string, any> = {}) {
    const hooks: Record<string, ((...args: any[]) => any)[]> = {}
    return {
      options: {
        rootDir: "f:/flare/flare",
        srcDir: "f:/flare/flare",
        buildDir: "f:/flare/flare/.nuxt",
        compatibilityDate: "2025-02-01",
        alias: {
          "#flare/auth/schema": "f:/flare/flare/.nuxt/auth-schema.mjs",
          "#flare/schema": "f:/flare/flare/.nuxt/schema.mjs",
        },
        dev: false,
        ...opts,
      },
      hook: (name: string, fn: (...args: any[]) => any) => {
        hooks[name] = hooks[name] || []
        hooks[name].push(fn)
      },
      _callHook: async (name: string, ...args: any[]) => {
        for (const fn of hooks[name] || []) {
          await fn(...args)
        }
      },
    }
  }

  const mockResolver: any = {
    resolve: (p: string) => `f:/flare/flare/${p}`,
  }

  const mockLogger: any = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }

  // ─── 1. buildDevWranglerConfig ─────────────────────────────────────────────

  describe("buildDevWranglerConfig", () => {
    it("strips AI binding in local dev when no remote flag or CF credentials exist", async () => {
      delete process.env.CLOUDFLARE_API_TOKEN
      delete process.env.CLOUDFLARE_ACCOUNT_ID
      delete process.env.FLARE_CF_REMOTE

      const nuxt = makeMockNuxt({ dev: true })
      const config = await buildDevWranglerConfig(nuxt as any, { ai: true } as any)

      expect(config.ai).toBeUndefined()
    })

    it("preserves AI binding in dev when remote: true is specified", async () => {
      delete process.env.CLOUDFLARE_API_TOKEN
      delete process.env.CLOUDFLARE_ACCOUNT_ID

      const nuxt = makeMockNuxt({ dev: true })
      const config = await buildDevWranglerConfig(nuxt as any, { ai: true, remote: true } as any)

      expect(config.ai).toBeDefined()
      expect(config.ai.binding).toBe("AI")
    })

    it("preserves AI binding in production builds", async () => {
      delete process.env.CLOUDFLARE_API_TOKEN
      delete process.env.CLOUDFLARE_ACCOUNT_ID

      const nuxt = makeMockNuxt({ dev: false })
      const config = await buildDevWranglerConfig(nuxt as any, { ai: true } as any)

      expect(config.ai).toBeDefined()
      expect(config.ai.binding).toBe("AI")
    })
  })

  // ─── 2. createWranglerConfig Core Invariants ──────────────────────────────

  describe("createWranglerConfig canonical invariants", () => {
    it("sets $schema, compatibility_date, nodejs_compat flag, and observability", async () => {
      const nuxt = makeMockNuxt()
      const config = await createWranglerConfig(nuxt as any, {} as any)

      expect(config.$schema).toContain("wrangler/config-schema.json")
      expect(config.compatibility_date).toBe("2025-02-01")
      expect(config.compatibility_flags).toContain("nodejs_compat")
      expect(config.observability).toEqual({ enabled: true })
    })

    it("resolves project name through resolveProjectName", async () => {
      const nuxt = makeMockNuxt()
      const config = await createWranglerConfig(nuxt as any, { name: "custom-suite-app" } as any)

      expect(config.name).toBe("custom-suite-app")
    })

    it("auto-wires Realtime DO bindings and migrations", async () => {
      const nuxt = makeMockNuxt()
      const config = await createWranglerConfig(nuxt as any, { realtime: true } as any)

      expect(config.durable_objects?.bindings).toBeDefined()
      const doBinding = config.durable_objects.bindings.find(
        (b: any) => b.class_name === "NuxtFlareRoomDO",
      )
      expect(doBinding).toBeDefined()
      expect(doBinding.name).toBe("FLARE_ROOM_DO")

      expect(config.migrations).toBeDefined()
      const migration = config.migrations.find((m: any) => m.tag === "v1-realtime-room")
      expect(migration).toBeDefined()
    })

    it("forwards realtime historyLimit and maxConnectionsPerRoom to wrangler vars", async () => {
      const nuxt = makeMockNuxt()
      const config = await createWranglerConfig(
        nuxt as any,
        {
          realtime: {
            historyLimit: 120,
            maxConnectionsPerRoom: 250,
          },
        } as any,
      )

      expect(config.vars).toBeDefined()
      expect(config.vars.REALTIME_HISTORY_LIMIT).toBe("120")
      expect(config.vars.MAX_CONNECTIONS_PER_ROOM).toBe("250")
    })

    it("auto-wires Agents DO with SQLite classes", async () => {
      const nuxt = makeMockNuxt()
      const config = await createWranglerConfig(nuxt as any, { agents: true } as any)

      expect(config.durable_objects?.bindings).toBeDefined()
      const agentBinding = config.durable_objects.bindings.find(
        (b: any) => b.class_name === "NuxtFlareAgentDO",
      )
      expect(agentBinding).toBeDefined()
      expect(agentBinding.name).toBe("FLARE_AGENT_DO")

      const agentMig = config.migrations.find((m: any) => m.tag === "v1-agent-do")
      expect(agentMig).toBeDefined()
      expect(agentMig.new_sqlite_classes).toContain("NuxtFlareAgentDO")
    })

    it("deduplicates array bindings when merged with rootConfig", async () => {
      const nuxt = makeMockNuxt()
      // Requesting both kv and cache results in multiple KV entries, deduplicated by binding name
      const config = await createWranglerConfig(nuxt as any, { kv: true, auth: true } as any)

      expect(config.kv_namespaces).toBeDefined()
      const kvBindings = config.kv_namespaces.map((ns: any) => ns.binding)
      const uniqueBindings = new Set(kvBindings)
      expect(kvBindings.length).toBe(uniqueBindings.size)
    })
  })

  // ─── 3. Nitro Hook Alignment (No Drift) ───────────────────────────────────

  describe("setupNitro wrangler unification in nitro:config", () => {
    it("attaches the canonical createWranglerConfig to nitroConfig.cloudflare.wrangler", async () => {
      const nuxt = makeMockNuxt({ dev: false })
      const options: any = {
        kv: true,
        blob: true,
        realtime: true,
        agents: true,
        ai: true,
        vectorize: true,
      }

      await setupNitro(options, nuxt as any, mockResolver, mockLogger)

      const nitroConfig: any = {
        alias: {},
        externals: { external: [] },
        rollupConfig: { external: [] },
      }

      await nuxt._callHook("nitro:config", nitroConfig)

      expect(nitroConfig.cloudflare).toBeDefined()
      expect(nitroConfig.cloudflare.deployConfig).toBe(true)
      expect(nitroConfig.cloudflare.nodeCompat).toBe(true)

      const wrangler = nitroConfig.cloudflare.wrangler
      expect(wrangler).toBeDefined()

      // Bindings from createWranglerConfig are directly present without drift
      expect(wrangler.kv_namespaces).toBeDefined()
      expect(wrangler.r2_buckets).toBeDefined()
      expect(wrangler.ai).toBeDefined()
      expect(wrangler.vectorize).toBeDefined()
      expect(wrangler.durable_objects?.bindings).toBeDefined()

      // Check DO bindings
      const doNames = wrangler.durable_objects.bindings.map((b: any) => b.name)
      expect(doNames).toContain("FLARE_ROOM_DO")
      expect(doNames).toContain("FLARE_AGENT_DO")
    })

    it("forwards runtime and schema aliases to nitroConfig.alias even when db: false", async () => {
      const nuxt = makeMockNuxt({ dev: false })
      const options: any = { db: false }

      await setupNitro(options, nuxt as any, mockResolver, mockLogger)

      const nitroConfig: any = {
        alias: {},
        externals: { external: [] },
        rollupConfig: { external: [] },
      }

      await nuxt._callHook("nitro:config", nitroConfig)

      expect(nitroConfig.alias["nuxtflare/server"]).toBeDefined()
      expect(nitroConfig.alias["nuxtflare/runtime"]).toBeDefined()
      expect(nitroConfig.alias["#flare/auth/schema"]).toBe("f:/flare/flare/.nuxt/auth-schema.mjs")
      expect(nitroConfig.alias["#flare/schema"]).toBe("f:/flare/flare/.nuxt/schema.mjs")
    })

    it("configures dev config path on nitroConfig.cloudflare.dev.configPath", async () => {
      const nuxt = makeMockNuxt({ dev: true })
      const options: any = { kv: true }

      await setupNitro(options, nuxt as any, mockResolver, mockLogger)

      const nitroConfig: any = {
        alias: {},
        externals: { external: [] },
        rollupConfig: { external: [] },
      }

      await nuxt._callHook("nitro:config", nitroConfig)

      expect(nitroConfig.cloudflare.dev).toBeDefined()
      expect(nitroConfig.cloudflare.dev.configPath).toContain("wrangler.json")
    })

    it("multi-database architecture discovered by createWranglerConfig is present on nitroConfig", async () => {
      const nuxt = makeMockNuxt({ dev: false })
      const options: any = {
        db: {
          databases: ["analytics", "warehouse"],
        },
      }

      await setupNitro(options, nuxt as any, mockResolver, mockLogger)

      const nitroConfig: any = {
        alias: {},
        externals: { external: [] },
        rollupConfig: { external: [] },
      }

      await nuxt._callHook("nitro:config", nitroConfig)

      const d1Databases = nitroConfig.cloudflare.wrangler.d1_databases
      expect(d1Databases).toBeDefined()
      const bindings = d1Databases.map((d: any) => d.binding)
      expect(bindings).toContain("DB")
      expect(bindings).toContain("ANALYTICS_DB")
      expect(bindings).toContain("WAREHOUSE_DB")
    })
  })
})
