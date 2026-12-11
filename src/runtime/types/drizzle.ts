import type { AnyRelations, defineRelations, ExtractTablesFromSchema } from "drizzle-orm"
import type { DrizzleD1Database } from "drizzle-orm/d1"

import type { D1Database } from "./d1"

/**
 * Derives the `TRelations` type that Drizzle RC infers when you call `defineRelations(schema)` with
 * no explicit relation config — i.e. every table is included but no foreign-key relations are
 * declared yet. This gives `db.query.<table>.findMany()` full type-safety without any cast.
 */
export type InferDrizzleRelations<TSchema extends Record<string, unknown>> = ReturnType<
  typeof defineRelations<ExtractTablesFromSchema<TSchema>>
>

export type NuxtFlareDrizzleDB<TRelations extends AnyRelations = AnyRelations> =
  DrizzleD1Database<TRelations> & {
    /** Access the raw underlying Cloudflare D1Database binding or database client. */
    raw(bindingName?: string): D1Database | unknown
    /** Current session bookmark token for Cloudflare D1 read replicas. */
    getBookmark?(): string | null
    /** Access the underlying primary database binding directly. */
    primary?(): D1Database
    /** Access the underlying replica database binding directly. */
    replica?(): D1Database
  }
