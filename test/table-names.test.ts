import { describe, it, expect } from "vite-plus/test"

import {
  resolveTableName,
  resolveIndexName,
  getTablePrefix,
} from "../src/runtime/server/utils/table-names"

describe("table-names resolution engine", () => {
  describe("resolveTableName", () => {
    it("returns clean singular name by default", () => {
      expect(resolveTableName("user")).toBe("user")
      expect(resolveTableName("session")).toBe("session")
      expect(resolveTableName("comment")).toBe("comment")
      expect(resolveTableName("customer")).toBe("customer")
      expect(resolveTableName("audit_log")).toBe("audit_log")
    })

    it("applies flare_ prefix when prefix is true", () => {
      expect(resolveTableName("user", true)).toBe("flare_user")
      expect(resolveTableName("comment", true)).toBe("flare_comment")
      expect(resolveTableName("audit_log", true)).toBe("flare_audit_log")
    })

    it("applies no prefix when prefix is false or empty", () => {
      expect(resolveTableName("user", false)).toBe("user")
      expect(resolveTableName("user", "")).toBe("user")
    })

    it("applies custom string prefix", () => {
      expect(resolveTableName("user", "q_")).toBe("q_user")
      expect(resolveTableName("comment", "q_")).toBe("q_comment")
      expect(resolveTableName("user", "myprefix")).toBe("myprefix_user")
    })

    it("respects granular table overrides", () => {
      const opts = {
        tablePrefix: "q_",
        tables: { user: "profiles" },
      }
      expect(resolveTableName("user", opts)).toBe("profiles")
      expect(resolveTableName("session", opts)).toBe("q_session")
    })
  })

  describe("resolveIndexName", () => {
    it("prepends idx_ and appends suffix", () => {
      expect(resolveIndexName("user", "email")).toBe("idx_user_email")
      expect(resolveIndexName("q_user", "email")).toBe("idx_q_user_email")
      expect(resolveIndexName("profiles", "user_id")).toBe("idx_profiles_user_id")
    })
  })

  describe("getTablePrefix", () => {
    it("handles boolean and string values properly", () => {
      expect(getTablePrefix(undefined, true)).toBe("flare_")
      expect(getTablePrefix(undefined, false)).toBe("")
      expect(getTablePrefix(undefined, "q_")).toBe("q_")
      expect(getTablePrefix(undefined, "app")).toBe("app_")
    })
  })
})
