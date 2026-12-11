import { snakeCase, text, integer } from "drizzle-orm/sqlite-core"

export const contacts = snakeCase.table("contacts", {
  id: integer().primaryKey({ autoIncrement: true }),
  name: text().notNull(),
  email: text().notNull().unique(),
  createdAt: text().$defaultFn(() => new Date().toISOString()),
})

export type Contact = typeof contacts.$inferSelect
export type NewContact = typeof contacts.$inferInsert
