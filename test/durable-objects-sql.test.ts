import { describe, it, expect, beforeEach, afterEach } from "vite-plus/test"

import { setCloudflareEnv } from "../src/runtime/bindings"
import {
  defineDurableObject,
  useDurableObject,
  clearDurableObjectStore,
  InMemoryDurableObjectStorage,
} from "../src/runtime/server/utils/durable-object"

describe("Embedded SQLite in Durable Objects (ctx.storage.sql)", () => {
  beforeEach(() => {
    clearDurableObjectStore()
    setCloudflareEnv({})
  })

  afterEach(() => {
    clearDurableObjectStore()
    setCloudflareEnv({})
  })

  // ── 1. InMemorySqlStorage Core SQL Engine ─────────────────────────────────────

  describe("InMemorySqlStorage execution engine", () => {
    it("creates tables and tracks database size", () => {
      const storage = new InMemoryDurableObjectStorage()
      expect(storage.sql.databaseSize).toBe(0)

      storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT, age INTEGER)",
      )
      expect(storage.sql.databaseSize).toBeGreaterThan(0)
    })

    it("inserts rows with positional parameter bindings and returns rowsWritten", () => {
      const storage = new InMemoryDurableObjectStorage()
      storage.sql.exec("CREATE TABLE users (id TEXT, name TEXT, age INTEGER)")

      const cursor1 = storage.sql.exec(
        "INSERT INTO users (id, name, age) VALUES (?, ?, ?)",
        "u1",
        "Alice",
        30,
      )
      expect(cursor1.rowsWritten).toBe(1)

      const cursor2 = storage.sql.exec(
        "INSERT INTO users (id, name, age) VALUES (?, ?, ?)",
        "u2",
        "Bob",
        25,
      )
      expect(cursor2.rowsWritten).toBe(1)

      const all = storage.sql.exec("SELECT * FROM users").toArray()
      expect(all).toHaveLength(2)
      expect(all[0]).toEqual({ id: "u1", name: "Alice", age: 30 })
      expect(all[1]).toEqual({ id: "u2", name: "Bob", age: 25 })
    })

    it("queries with WHERE conditions and parameter bindings", () => {
      const storage = new InMemoryDurableObjectStorage()
      storage.sql.exec("CREATE TABLE products (id TEXT, category TEXT, price REAL)")
      storage.sql.exec(
        "INSERT INTO products (id, category, price) VALUES (?, ?, ?)",
        "p1",
        "books",
        19.99,
      )
      storage.sql.exec(
        "INSERT INTO products (id, category, price) VALUES (?, ?, ?)",
        "p2",
        "tech",
        299.99,
      )
      storage.sql.exec(
        "INSERT INTO products (id, category, price) VALUES (?, ?, ?)",
        "p3",
        "books",
        9.99,
      )

      // Query by equality
      const books = storage.sql.exec("SELECT * FROM products WHERE category = ?", "books").toArray()
      expect(books).toHaveLength(2)

      // Query with comparison operators
      const expensive = storage.sql.exec("SELECT * FROM products WHERE price > ?", 50).toArray()
      expect(expensive).toHaveLength(1)
      expect(expensive[0].id).toBe("p2")

      // Query with AND
      const cheapBooks = storage.sql
        .exec("SELECT * FROM products WHERE category = ? AND price < ?", "books", 15)
        .toArray()
      expect(cheapBooks).toHaveLength(1)
      expect(cheapBooks[0].id).toBe("p3")
    })

    it("supports ORDER BY, LIMIT, and OFFSET", () => {
      const storage = new InMemoryDurableObjectStorage()
      storage.sql.exec("CREATE TABLE scores (player TEXT, score INTEGER)")
      storage.sql.exec("INSERT INTO scores (player, score) VALUES (?, ?)", "Alice", 100)
      storage.sql.exec("INSERT INTO scores (player, score) VALUES (?, ?)", "Bob", 300)
      storage.sql.exec("INSERT INTO scores (player, score) VALUES (?, ?)", "Charlie", 200)

      // ORDER BY score DESC
      const top = storage.sql.exec("SELECT * FROM scores ORDER BY score DESC").toArray()
      expect(top[0].player).toBe("Bob")
      expect(top[1].player).toBe("Charlie")
      expect(top[2].player).toBe("Alice")

      // LIMIT and OFFSET
      const paged = storage.sql
        .exec("SELECT * FROM scores ORDER BY score DESC LIMIT 1 OFFSET 1")
        .toArray()
      expect(paged).toHaveLength(1)
      expect(paged[0].player).toBe("Charlie")
    })

    it("supports SELECT COUNT(*)", () => {
      const storage = new InMemoryDurableObjectStorage()
      storage.sql.exec("CREATE TABLE items (id TEXT)")
      storage.sql.exec("INSERT INTO items (id) VALUES (?)", "1")
      storage.sql.exec("INSERT INTO items (id) VALUES (?)", "2")
      storage.sql.exec("INSERT INTO items (id) VALUES (?)", "3")

      const cursor = storage.sql.exec("SELECT COUNT(*) FROM items")
      const result = cursor.one()
      expect(result).toBeDefined()
      expect(result.count).toBe(3)
    })

    it("updates rows with WHERE clause", () => {
      const storage = new InMemoryDurableObjectStorage()
      storage.sql.exec("CREATE TABLE accounts (id TEXT, balance INTEGER)")
      storage.sql.exec("INSERT INTO accounts (id, balance) VALUES (?, ?)", "acc1", 100)

      const updateCursor = storage.sql.exec(
        "UPDATE accounts SET balance = ? WHERE id = ?",
        250,
        "acc1",
      )
      expect(updateCursor.rowsWritten).toBe(1)

      const row = storage.sql.exec("SELECT * FROM accounts WHERE id = ?", "acc1").one()
      expect(row.balance).toBe(250)
    })

    it("deletes rows matching WHERE clause", () => {
      const storage = new InMemoryDurableObjectStorage()
      storage.sql.exec("CREATE TABLE logs (id TEXT, level TEXT)")
      storage.sql.exec("INSERT INTO logs (id, level) VALUES (?, ?)", "1", "info")
      storage.sql.exec("INSERT INTO logs (id, level) VALUES (?, ?)", "2", "debug")
      storage.sql.exec("INSERT INTO logs (id, level) VALUES (?, ?)", "3", "error")

      const delCursor = storage.sql.exec("DELETE FROM logs WHERE level = ?", "debug")
      expect(delCursor.rowsWritten).toBe(1)

      const remaining = storage.sql.exec("SELECT * FROM logs").toArray()
      expect(remaining).toHaveLength(2)
      expect(remaining.map((r: any) => r.level)).toEqual(["info", "error"])
    })

    it("cursor is iterable with for..of", () => {
      const storage = new InMemoryDurableObjectStorage()
      storage.sql.exec("CREATE TABLE tags (name TEXT)")
      storage.sql.exec("INSERT INTO tags (name) VALUES (?)", "tag1")
      storage.sql.exec("INSERT INTO tags (name) VALUES (?)", "tag2")

      const names: string[] = []
      const cursor = storage.sql.exec<{ name: string }>("SELECT * FROM tags")
      for (const row of cursor) {
        names.push(row.name)
      }
      expect(names).toEqual(["tag1", "tag2"])
    })
  })

  // ── 2. Object-Literal DO with Embedded SQLite (this.sql) ──────────────────────

  describe("defineDurableObject with object-literal and this.sql", () => {
    it("runs embedded SQLite statements directly from RPC methods via this.sql", async () => {
      interface ChatDO {
        addMessage(author: string, text: string): Promise<number>
        getMessages(limit?: number): Promise<any[]>
        getMessageCount(): Promise<number>
      }

      const ChatRoomDO = defineDurableObject<ChatDO>({
        name: "ChatRoomDO",

        async addMessage(author: string, text: string) {
          // Initialize table if not exists
          this.sql.exec(
            "CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY, author TEXT, text TEXT, created_at INTEGER)",
          )
          const cursor = this.sql.exec(
            "INSERT INTO chat (author, text, created_at) VALUES (?, ?, ?)",
            author,
            text,
            Date.now(),
          )
          return cursor.rowsWritten
        },

        async getMessages(limit = 10) {
          return this.sql
            .exec("SELECT * FROM chat ORDER BY created_at ASC LIMIT ?", limit)
            .toArray()
        },

        async getMessageCount() {
          const row = this.sql.exec("SELECT COUNT(*) FROM chat").one()
          return row?.count || 0
        },
      })

      const room = useDurableObject<ChatDO>("ChatRoomDO", "general")

      // Add messages
      await room.addMessage("Alice", "Hello World!")
      await room.addMessage("Bob", "Hey Alice!")

      // Query via RPC
      const count = await room.getMessageCount()
      expect(count).toBe(2)

      const messages = await room.getMessages()
      expect(messages).toHaveLength(2)
      expect(messages[0].author).toBe("Alice")
      expect(messages[0].text).toBe("Hello World!")
      expect(messages[1].author).toBe("Bob")
      expect(messages[1].text).toBe("Hey Alice!")
    })
  })

  // ── 3. Class-Based DO with Embedded SQLite (this.sql) ─────────────────────────

  describe("defineDurableObject with class syntax and this.sql", () => {
    it("allows class-based Durable Objects to use this.sql and this.storage.sql", async () => {
      interface LeaderboardDO {
        submitScore(player: string, points: number): Promise<void>
        getTopPlayers(count?: number): Promise<any[]>
      }

      const LeaderboardClass = defineDurableObject<LeaderboardDO>(
        class Leaderboard implements LeaderboardDO {
          // Injected context properties
          sql!: any
          storage!: any

          async submitScore(player: string, points: number): Promise<void> {
            this.sql.exec(
              "CREATE TABLE IF NOT EXISTS leaderboard (player TEXT PRIMARY KEY, points INTEGER)",
            )
            this.sql.exec(
              "INSERT OR REPLACE INTO leaderboard (player, points) VALUES (?, ?)",
              player,
              points,
            )
          }

          async getTopPlayers(count = 5): Promise<any[]> {
            return this.sql
              .exec("SELECT * FROM leaderboard ORDER BY points DESC LIMIT ?", count)
              .toArray()
          }
        },
      )

      const lb = useDurableObject<LeaderboardDO>(LeaderboardClass, "season-1")

      await lb.submitScore("PlayerOne", 500)
      await lb.submitScore("PlayerTwo", 1200)
      await lb.submitScore("PlayerThree", 850)

      const top = await lb.getTopPlayers(2)
      expect(top).toHaveLength(2)
      expect(top[0].player).toBe("PlayerTwo")
      expect(top[0].points).toBe(1200)
      expect(top[1].player).toBe("PlayerThree")
      expect(top[1].points).toBe(850)
    })
  })
})
