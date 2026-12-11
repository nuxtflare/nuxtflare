import { snakeCase, text, integer } from "drizzle-orm/sqlite-core"

export const analyticsEvents = snakeCase.table("analytics_events", {
  id: text().primaryKey(),
  event: text().notNull(),
  userId: text(),
  properties: text({ mode: "json" }).$type<Record<string, unknown>>(),
  timestamp: integer()
    .notNull()
    .$defaultFn(() => Date.now()),
})
