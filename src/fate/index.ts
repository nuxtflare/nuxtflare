/**
 * NuxtFlare/fate — DX helpers for integrating Fate Relay-style data fetching.
 *
 * Usage in `server/fate/views.ts`:
 *
 * ```ts
 * import { defineFateViews } from "nuxtflare/fate"
 * import type { InferSelectModel } from "drizzle-orm"
 * import { recipes } from "../db/schema/recipes"
 *
 * type RecipeRow = InferSelectModel<typeof recipes>
 *
 * export default defineFateViews({
 *   recipes: {
 *     entity: "Recipe",
 *     fields: ["id", "name", "description", "thumbnail"] as (keyof RecipeRow)[],
 *     resolve: async ({ db, schema }) => db.select().from(schema.recipes).all(),
 *   },
 * })
 * ```
 *
 * Usage in `app/fate/views.ts`:
 *
 * ```ts
 * import { defineFateView } from "nuxtflare/fate"
 * import type { Recipe } from "~~/server/fate/views"
 *
 * export const RecipeCardView = defineFateView<Recipe>([
 *   "id",
 *   "name",
 *   "description",
 *   "thumbnail",
 * ])
 * ```
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export type FateListOptions = {
  orderBy?: Array<Record<string, "asc" | "desc">>
  limit?: number
  [key: string]: any
}

export type FateViewDef<TRow extends Record<string, any> = Record<string, any>> = {
  /** The Fate entity name, e.g. `"Recipe"` */
  entity: string
  /** Fields to expose from the drizzle row (security whitelist) */
  fields: (keyof TRow)[]
  /** Set to `'list'` for paginated collections (default), or `'node'` for single-entity */
  type?: "list" | "node"
  /** Optional ordering / limit passed to `list()` */
  listOptions?: FateListOptions
  /** Optional per-view principal gate (`true` requires `user`, or custom predicate) */
  auth?: boolean | ((ctx: { user: any; session: any; ctx: any }) => boolean | Promise<boolean>)
  /** Resolver: receives a typed `db`, `schema`, request event `ctx`, `user`, and `session` */
  resolve: (ctx: { db: any; schema: any; ctx: any; user: any; session: any }) => Promise<TRow[]>
}

export type FateViewMap = Record<string, FateViewDef<any>>

export type FateViews = {
  roots: Record<string, any>
  lists: Record<string, any>
}

// ─── Server-side helpers ──────────────────────────────────────────────────────

/**
 * Define Fate server views from a plain config object. Wraps `dataView`, `list`, and resolver
 * wiring from `@nkzw/fate/server`. Returns a `{ roots, lists }` object expected by the flare
 * virtual fate handler.
 */
export function defineFateViews<T extends FateViewMap>(config: T): FateViews {
  // Lazily require fate/server so this module can be imported in module-setup
  // context even before @nkzw/fate is installed.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fateServer = require("@nkzw/fate/server")
  const { dataView, list } = fateServer

  const roots: Record<string, any> = {}
  const lists: Record<string, any> = {}

  for (const [key, def] of Object.entries(config) as [string, FateViewDef][]) {
    const fieldMask = Object.fromEntries(def.fields.map((f) => [f as string, true]))
    const dv = (dataView as any)(def.entity)(fieldMask)

    if (def.type === "node") {
      roots[key] = dv
    } else {
      roots[key] = (list as any)(dv, def.listOptions ?? {})
      lists[key] = {
        resolve: async ({ ctx }: any) => {
          const event = ctx?.event ?? ctx
          const user = ctx?.user ?? event?.context?.user ?? null
          const session = ctx?.session ?? event?.context?.auth ?? null

          if (def.auth === true && !user) {
            throw Object.assign(new Error("Unauthorized: Authentication required"), {
              statusCode: 401,
            })
          }
          if (typeof def.auth === "function") {
            const allowed = await def.auth({ user, session, ctx: event })
            if (!allowed) {
              throw Object.assign(
                new Error(
                  user
                    ? "Forbidden: Insufficient permissions"
                    : "Unauthorized: Authentication required",
                ),
                { statusCode: user ? 403 : 401 },
              )
            }
          }

          // Lazily import user schema at runtime (virtual module resolves in user project)
          let schema: any = {}
          try {
            // Try to load the user's drizzle schema (available at runtime via flare virtual module)
            schema = await import(/* @vite-ignore */ "#flare/db/schema")
          } catch {
            // schema stays empty — resolver gets empty schema, user can pass their own
          }

          const { createDrizzle } = await import("nuxtflare/runtime")
          const db = createDrizzle(schema, undefined, event)
          const rows = await def.resolve({ db, schema, ctx: event, user, session })

          return {
            items: rows.map((row: any) => ({
              cursor: String(row.id ?? Math.random()),
              node: {
                __typename: def.entity,
                ...Object.fromEntries((def.fields as string[]).map((f) => [f, row[f]])),
              },
            })),
            pagination: {
              hasNextPage: false,
              hasPreviousPage: false,
            },
          }
        },
      }
    }
  }

  return { roots, lists }
}

// ─── Client-side helpers ──────────────────────────────────────────────────────

/**
 * Define a client-side Fate view selector for a component. Removes the awkward `view<T>()({})`
 * double-call syntax from `vue-fate`.
 *
 * @example
 *   ;```ts
 *   // Before (raw vue-fate):
 *   import { view } from "vue-fate"
 *   export const RecipeCardView = view<Recipe>()({ id: true, name: true })
 *
 *   // After (flare/fate):
 *   import { defineFateView } from "nuxtflare/fate"
 *   export const RecipeCardView = defineFateView<Recipe>(["id", "name"])
 *   ```
 */
export function defineFateView<T extends Record<string, any>>(fields: (keyof T)[]): any {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { view } = require("vue-fate")
  const mask = Object.fromEntries(fields.map((f) => [f as string, true]))
  return (view as any)()(mask)
}
