import { sqliteTable, text } from "drizzle-orm/sqlite-core"
import { describe, expect, it } from "vite-plus/test"

import {
  resolveAuthTableName,
  resolveSchemaTableName,
} from "../src/runtime/server/utils/schema-resolver"

describe("runtime schema-table resolver", () => {
  it("extracts table names from explicit Drizzle tables", async () => {
    const customUsers = sqliteTable("profiles", {
      id: text("id").primaryKey(),
    })
    const customSessions = sqliteTable("device_sessions", {
      id: text("id").primaryKey(),
    })
    const customComments = sqliteTable("post_comments", {
      id: text("id").primaryKey(),
    })

    await expect(resolveAuthTableName(undefined, "user", { userTable: customUsers })).resolves.toBe(
      "profiles",
    )
    await expect(
      resolveAuthTableName(undefined, "session", { sessionTable: customSessions }),
    ).resolves.toBe("device_sessions")
    await expect(
      resolveSchemaTableName(undefined, "comment", { commentTable: customComments }),
    ).resolves.toBe("post_comments")
  })

  it("throws a clear error when an explicit table override is undefined", async () => {
    await expect(
      resolveAuthTableName(undefined, "session", { sessionTable: undefined }),
    ).rejects.toThrow(/sessionTable.*flare\/db\/schema\.ts/)

    await expect(
      resolveSchemaTableName(undefined, "notification", { notificationTable: undefined }),
    ).rejects.toThrow(/notificationTable.*flare\/db\/schema\.ts/)
  })

  it("falls back to default table name outside Nuxt #flare/schema context", async () => {
    await expect(resolveAuthTableName(undefined, "session")).resolves.toBe("session")
    await expect(resolveAuthTableName(undefined, "user")).resolves.toBe("user")
    await expect(resolveSchemaTableName(undefined, "comment")).resolves.toBe("comment")
  })
})
