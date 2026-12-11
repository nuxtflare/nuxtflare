import { existsSync } from "node:fs"

import { addServerImports, hasNuxtModule } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"
import { defu } from "defu"

import type { FlareOptions } from "../types"
import { resolveBindingName, setDefaultBinding } from "../utils/bindings"
import { discoverDatabases } from "../utils/drizzle"

export async function setupD1(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  // @nuxt/content v3 integration â€” auto-configure Content's local SQLite connector
  if ((options.db || options.d1) && hasNuxtModule("@nuxt/content")) {
    const contentOpts = (nuxt.options as any).content
    if (!contentOpts?.experimental?.sqliteConnector) {
      ;(nuxt.options as any).content = defu(contentOpts ?? {}, {
        experimental: { sqliteConnector: "native" },
      })
    }
  }

  if (options.db || options.d1) {
    const dbBinding = typeof options.db === "object" ? options.db.binding : undefined
    setDefaultBinding(nuxt, "db", resolveBindingName("db", dbBinding))

    const layers = (nuxt.options as any)._layers || [
      { cwd: nuxt.options.rootDir, config: nuxt.options },
    ]
    const allDbs = discoverDatabases(layers, options)
    for (const d of allDbs) {
      if (!d.isPrimary && d.schemaFiles.length === 0 && !existsSync(d.dir)) {
        logger.warn(
          `[flare] db.databases: "${d.name}" has no schema directory at flare/db/${d.dirName}/ — Drizzle client will have an empty schema.`,
        )
      }
    }
  }

  const isDrizzle = Boolean(options.db || options.d1)
  // 7. Cloudflare D1 Database Auto-Imports
  if (options.db || options.d1) {
    if (isDrizzle) {
      addServerImports([
        {
          name: "db",
          from: "#flare/db/client",
        },
        {
          name: "d1",
          from: "nuxtflare/server",
        },
        {
          name: "useDrizzle",
          from: resolver.resolve("./runtime/server/utils/drizzle"),
        },

        {
          name: "schema",
          from: "#flare/schema",
        },
        {
          name: "createDB",
          from: "nuxtflare/server",
        },

        {
          name: "useD1",
          from: "nuxtflare/server",
        },
        {
          name: "getD1Binding",
          from: "nuxtflare/server",
        },
        {
          name: "detectDatabaseDialect",
          from: "nuxtflare/server",
        },
        {
          name: "getDatabaseInfo",
          from: "nuxtflare/server",
        },
        {
          name: "useDatabaseInfo",
          from: "nuxtflare/server",
        },
        {
          name: "paginateCursor",
          from: "nuxtflare/server",
        },
        {
          name: "buildCursorPage",
          from: "nuxtflare/server",
        },
        {
          name: "encodeCursor",
          from: "nuxtflare/server",
        },
        {
          name: "decodeCursor",
          from: "nuxtflare/server",
        },
        ...[
          "sql",
          "eq",
          "ne",
          "gt",
          "gte",
          "lt",
          "lte",
          "and",
          "or",
          "not",
          "desc",
          "asc",
          "like",
          "notLike",
          "ilike",
          "notIlike",
          "inArray",
          "notInArray",
          "isNull",
          "isNotNull",
          "between",
          "notBetween",
          "count",
          "countDistinct",
          "avg",
          "max",
          "min",
          "sum",
          "defineRelations",
        ].map((name) => ({ name, from: "drizzle-orm" })),
      ])
    }
  }
}
