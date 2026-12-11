import { mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect } from "vite-plus/test"

import { resolveKvTargetArgs } from "../src/cli/commands/kv/helpers"
import { kv } from "../src/cli/commands/kv/index"
import { resolveStorageBucket } from "../src/cli/commands/storage/helpers"
import { storage } from "../src/cli/commands/storage/index"

describe("CLI Edge Resources (nf kv & nf storage)", () => {
  describe("nf kv command structure", () => {
    it("defines kv subcommands and aliases", () => {
      const meta = kv.meta as any
      expect(meta?.name).toBe("kv")

      const sub = (kv as any).subCommands
      expect(sub).toHaveProperty("list")
      expect(sub).toHaveProperty("ls")
      expect(sub).toHaveProperty("get")
      expect(sub).toHaveProperty("set")
      expect(sub).toHaveProperty("put")
      expect(sub).toHaveProperty("delete")
      expect(sub).toHaveProperty("del")
      expect(sub).toHaveProperty("rm")
      expect(sub).toHaveProperty("namespaces")
      expect(sub).toHaveProperty("ns")
    })

    it("defines correct arguments for kv subcommands", () => {
      const sub = (kv as any).subCommands

      expect(sub.list.args).toHaveProperty("prefix")
      expect(sub.list.args).toHaveProperty("binding")
      expect(sub.list.args).toHaveProperty("namespaceId")
      expect(sub.list.args).toHaveProperty("local")
      expect(sub.list.args).toHaveProperty("remote")

      expect(sub.get.args).toHaveProperty("key")
      expect(sub.get.args.key.required).toBe(true)
      expect(sub.get.args).toHaveProperty("text")

      expect(sub.set.args).toHaveProperty("key")
      expect(sub.set.args).toHaveProperty("value")
      expect(sub.set.args).toHaveProperty("ttl")

      expect(sub.delete.args).toHaveProperty("key")
    })

    it("resolves target arguments with precedence", () => {
      const testDir = join(tmpdir(), `test-kv-res-${Date.now()}`)
      mkdirSync(testDir, { recursive: true })

      try {
        // 1. Explicit namespace ID
        expect(resolveKvTargetArgs(testDir, { namespaceId: "ns-123" })).toEqual([
          "--namespace-id",
          "ns-123",
        ])

        // 2. Explicit binding
        expect(resolveKvTargetArgs(testDir, { binding: "MY_KV" })).toEqual(["--binding", "MY_KV"])

        // 3. Flags: remote / local
        expect(resolveKvTargetArgs(testDir, { binding: "MY_KV", remote: true })).toEqual([
          "--binding",
          "MY_KV",
          "--remote",
        ])

        // 4. From wrangler.json
        writeFileSync(
          join(testDir, "wrangler.json"),
          JSON.stringify({
            kv_namespaces: [{ binding: "CUSTOM_STORE", id: "cf-kv-id" }],
          }),
        )

        expect(resolveKvTargetArgs(testDir, {})).toEqual(["--binding", "CUSTOM_STORE"])
      } finally {
        if (existsSync(testDir)) {
          rmSync(testDir, { recursive: true, force: true })
        }
      }
    })
  })

  describe("nf storage command structure", () => {
    it("defines storage subcommands and aliases", () => {
      const meta = storage.meta as any
      expect(meta?.name).toBe("storage")

      const sub = (storage as any).subCommands
      expect(sub).toHaveProperty("list")
      expect(sub).toHaveProperty("ls")
      expect(sub).toHaveProperty("upload")
      expect(sub).toHaveProperty("put")
      expect(sub).toHaveProperty("download")
      expect(sub).toHaveProperty("get")
      expect(sub).toHaveProperty("delete")
      expect(sub).toHaveProperty("del")
      expect(sub).toHaveProperty("rm")
      expect(sub).toHaveProperty("buckets")
    })

    it("defines correct arguments for storage subcommands", () => {
      const sub = (storage as any).subCommands

      expect(sub.list.args).toHaveProperty("bucket")
      expect(sub.list.args).toHaveProperty("prefix")

      expect(sub.upload.args).toHaveProperty("file")
      expect(sub.upload.args.file.required).toBe(true)
      expect(sub.upload.args).toHaveProperty("key")

      expect(sub.download.args).toHaveProperty("key")
      expect(sub.download.args.key.required).toBe(true)
      expect(sub.download.args).toHaveProperty("file")

      expect(sub.delete.args).toHaveProperty("key")
      expect(sub.delete.args.key.required).toBe(true)
    })

    it("resolves R2 bucket with precedence", () => {
      const testDir = join(tmpdir(), `test-storage-res-${Date.now()}`)
      mkdirSync(testDir, { recursive: true })

      try {
        // 1. Explicit bucket
        expect(resolveStorageBucket(testDir, { bucket: "custom-bucket" })).toBe("custom-bucket")

        // 2. From wrangler.json
        writeFileSync(
          join(testDir, "wrangler.json"),
          JSON.stringify({
            r2_buckets: [
              { binding: "BLOB", bucket_name: "prod-media" },
              { binding: "ARCHIVE", bucket_name: "cold-archive" },
            ],
          }),
        )

        expect(resolveStorageBucket(testDir, {})).toBe("prod-media")
        expect(resolveStorageBucket(testDir, { binding: "ARCHIVE" })).toBe("cold-archive")
      } finally {
        if (existsSync(testDir)) {
          rmSync(testDir, { recursive: true, force: true })
        }
      }
    })
  })
})
