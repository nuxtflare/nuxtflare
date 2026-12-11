import { mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect, afterAll } from "vite-plus/test"

import { singularize, toPascalCase, toCamelCase, scanSchemaExports } from "../src/utils/drizzle"

describe("Drizzle Zero-Boilerplate Schema Utilities", () => {
  describe("singularize", () => {
    it("converts regular plurals to singular", () => {
      expect(singularize("users")).toBe("user")
      expect(singularize("posts")).toBe("post")
      expect(singularize("products")).toBe("product")
      expect(singularize("comments")).toBe("comment")
      expect(singularize("items")).toBe("item")
    })

    it("handles -ies to -y plurals", () => {
      expect(singularize("categories")).toBe("category")
      expect(singularize("companies")).toBe("company")
      expect(singularize("deliveries")).toBe("delivery")
      expect(singularize("proxies")).toBe("proxy")
    })

    it("handles -sses plurals preserving double s", () => {
      expect(singularize("addresses")).toBe("address")
      expect(singularize("passes")).toBe("pass")
      expect(singularize("classes")).toBe("class")
    })

    it("handles -xes plurals", () => {
      expect(singularize("boxes")).toBe("box")
      expect(singularize("indexes")).toBe("index")
    })

    it("handles -ches and -shes plurals", () => {
      expect(singularize("branches")).toBe("branch")
      expect(singularize("batches")).toBe("batch")
      expect(singularize("wishes")).toBe("wish")
    })

    it("strips table and _table suffixes", () => {
      expect(singularize("usersTable")).toBe("user")
      expect(singularize("users_table")).toBe("user")
      expect(singularize("postsTable")).toBe("post")
      expect(singularize("order_items_table")).toBe("order_item")
      expect(singularize("table")).toBe("table")
    })

    it("preserves singular words that end in s or irregular nouns", () => {
      expect(singularize("status")).toBe("status")
      expect(singularize("news")).toBe("news")
      expect(singularize("basis")).toBe("basis")
      expect(singularize("user")).toBe("user")
      expect(singularize("post")).toBe("post")
      expect(singularize("profile")).toBe("profile")
    })
  })

  describe("toPascalCase", () => {
    it("converts kebab-case, snake_case, and camelCase to PascalCase", () => {
      expect(toPascalCase("user")).toBe("User")
      expect(toPascalCase("order_item")).toBe("OrderItem")
      expect(toPascalCase("order-item")).toBe("OrderItem")
      expect(toPascalCase("orderItem")).toBe("OrderItem")
      expect(toPascalCase("blog_post_comment")).toBe("BlogPostComment")
    })
  })

  describe("toCamelCase", () => {
    it("converts PascalCase and snake_case to camelCase", () => {
      expect(toCamelCase("User")).toBe("user")
      expect(toCamelCase("OrderItem")).toBe("orderItem")
      expect(toCamelCase("order_item")).toBe("orderItem")
      expect(toCamelCase("blog_post_comment")).toBe("blogPostComment")
    })
  })

  describe("scanSchemaExports", () => {
    const testDir = join(tmpdir(), `flare-drizzle-scan-test-${Date.now()}`)
    mkdirSync(testDir, { recursive: true })

    afterAll(() => {
      try {
        rmSync(testDir, { recursive: true, force: true })
      } catch {}
    })

    it("discovers tables, explicit types, and explicit zod schemas", () => {
      const schemaFile = join(testDir, "schema.ts")
      const content = `
import { snakeCase, text, integer } from "drizzle-orm/sqlite-core"
import { pgTable, varchar } from "drizzle-orm/pg-core"
import { createSelectSchema, createInsertSchema } from "drizzle-orm/zod"

export const users = snakeCase.table("users", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
})

export const orderItems = pgTable("order_items", {
  id: varchar("id").primaryKey(),
  quantity: integer("quantity").notNull(),
})

// Constants that must be ignored
export const ALL_USERS_TABLE_NAMES = ["users"]
export const USERS_NAMES = ["users"]

// Explicitly exported type
export type User = typeof users.$inferSelect

// Explicitly exported Zod schemas
export const createUserSchema = createInsertSchema(users)
export const userSelectSchema = createSelectSchema(users)
`
      writeFileSync(schemaFile, content, "utf-8")

      const result = scanSchemaExports([schemaFile])

      // Tables
      expect(result.tables.length).toBe(2)
      const userTable = result.tables.find((t) => t.name === "users")
      expect(userTable).toBeDefined()
      expect(userTable?.modelName).toBe("User")
      expect(userTable?.camelName).toBe("user")

      const orderItemTable = result.tables.find((t) => t.name === "orderItems")
      expect(orderItemTable).toBeDefined()
      expect(orderItemTable?.modelName).toBe("OrderItem")
      expect(orderItemTable?.camelName).toBe("orderItem")

      // Explicit types
      expect(result.types.length).toBe(1)
      expect(result.types[0]?.name).toBe("User")

      // Explicit Zod schemas
      expect(result.zod.length).toBe(2)
      const zodNames = result.zod.map((z) => z.name)
      expect(zodNames).toContain("createUserSchema")
      expect(zodNames).toContain("userSelectSchema")
    })

    it("discovers tables declared with snakeCase.table", () => {
      const schemaFile = join(testDir, "snake-schema.ts")
      const content = `
import { snakeCase, text, integer } from "drizzle-orm/sqlite-core"

export const users = snakeCase.table("users", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  createdAt: integer({ mode: "timestamp" }),
})

export const posts = snakeCase.table("posts", {
  id: text().primaryKey(),
  title: text().notNull(),
})
`
      writeFileSync(schemaFile, content, "utf-8")

      const result = scanSchemaExports([schemaFile])
      expect(result.tables.length).toBe(2)
      expect(result.tables[0]?.name).toBe("users")
      expect(result.tables[0]?.modelName).toBe("User")
      expect(result.tables[0]?.camelName).toBe("user")
      expect(result.tables[1]?.name).toBe("posts")
      expect(result.tables[1]?.modelName).toBe("Post")
      expect(result.tables[1]?.camelName).toBe("post")
    })

    it("skips non-existent files gracefully", () => {
      const nonExistent = join(testDir, "does-not-exist.ts")
      const result = scanSchemaExports([nonExistent])
      expect(result.tables).toEqual([])
      expect(result.types).toEqual([])
      expect(result.zod).toEqual([])
    })

    it("detects tables declared across multiple dialects", () => {
      const schemaFile = join(testDir, "multi-dialect.ts")
      const content = `
import { snakeCase, text } from "drizzle-orm/sqlite-core"
import { pgTable, text as pgText } from "drizzle-orm/pg-core"
import { mysqlTable, varchar } from "drizzle-orm/mysql-core"

export const posts = snakeCase.table("posts", { id: text().primaryKey() })
export const comments = pgTable("comments", { id: pgText("id").primaryKey() })
export const tags = mysqlTable("tags", { id: varchar("id", { length: 50 }).primaryKey() })
`
      writeFileSync(schemaFile, content, "utf-8")
      const result = scanSchemaExports([schemaFile])
      expect(result.tables.map((t) => t.name)).toEqual(["posts", "comments", "tags"])
      expect(result.tables.map((t) => t.modelName)).toEqual(["Post", "Comment", "Tag"])
      expect(result.tables.map((t) => t.camelName)).toEqual(["post", "comment", "tag"])
    })
  })
})
