import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test"

import { discoverRealtimeRooms } from "../src/utils/realtime"

describe("File-Based Realtime Rooms (flare/realtime/)", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "flare-realtime-test-"))
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it("returns empty array when flare/realtime/ does not exist", () => {
    expect(discoverRealtimeRooms([{ cwd: tmpDir }])).toEqual([])
  })

  it("discovers flare/realtime/index.ts as default room config", () => {
    mkdirSync(join(tmpDir, "nuxtflare/realtime"), { recursive: true })
    writeFileSync(
      join(tmpDir, "nuxtflare/realtime/index.ts"),
      `export default defineRoom({
        presence: true,
        history: 100,
        auth: "required",
        maxConnections: 200,
        heartbeatInterval: 15000,
      })`,
    )

    const result = discoverRealtimeRooms([{ cwd: tmpDir }])
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      name: "default",
      isDefault: true,
      pattern: "*",
      presence: true,
      history: 100,
      auth: "required",
      maxConnections: 200,
      heartbeatInterval: 15000,
    })
  })

  it("discovers named room flare/realtime/chat.ts", () => {
    mkdirSync(join(tmpDir, "nuxtflare/realtime"), { recursive: true })
    writeFileSync(
      join(tmpDir, "nuxtflare/realtime/chat.ts"),
      `export default defineRoom({
        pattern: "chat:*",
        presence: false,
        history: 50,
        auth: true,
      })`,
    )

    const result = discoverRealtimeRooms([{ cwd: tmpDir }])
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      name: "chat",
      isDefault: false,
      pattern: "chat:*",
      presence: false,
      history: 50,
      auth: true,
    })
  })

  it("defaults pattern to filename when pattern is omitted", () => {
    mkdirSync(join(tmpDir, "nuxtflare/realtime"), { recursive: true })
    writeFileSync(
      join(tmpDir, "nuxtflare/realtime/lobby.ts"),
      `export default defineRoom({ presence: true })`,
    )

    const result = discoverRealtimeRooms([{ cwd: tmpDir }])
    expect(result[0]?.pattern).toBe("lobby")
  })
})
