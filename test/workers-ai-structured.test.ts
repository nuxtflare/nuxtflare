import { describe, it, expect, vi, beforeEach } from "vite-plus/test"
import { z } from "zod"

// Mock virtual modules before importing
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { createAI } from "../src/runtime/ai"
import { setCloudflareEnv } from "../src/runtime/bindings"
import {
  isZodSchema,
  schemaToJsonSchema,
  extractJsonObject,
  synthesizeMockFromSchema,
  generateObject,
  generateText,
  defineTool,
} from "../src/runtime/server/utils/ai"

describe("Workers AI Structured Outputs & Function Calling (ai.generateObject)", () => {
  beforeEach(() => {
    setCloudflareEnv({})
  })

  // ── 1. Schema Detection & Conversion ──────────────────────────────────────────

  describe("isZodSchema & schemaToJsonSchema", () => {
    it("detects Zod schemas correctly", () => {
      const zodSchema = z.object({ name: z.string() })
      expect(isZodSchema(zodSchema)).toBe(true)
      expect(isZodSchema({ type: "object", properties: {} })).toBe(false)
      expect(isZodSchema(null)).toBe(false)
      expect(isZodSchema("string")).toBe(false)
    })

    it("converts a Zod schema to a valid JSON Schema object", () => {
      const userSchema = z.object({
        name: z.string(),
        age: z.number(),
        active: z.boolean(),
        tags: z.array(z.string()),
      })

      const jsonSchema = schemaToJsonSchema(userSchema)
      expect(jsonSchema).toBeDefined()
      expect(jsonSchema.type).toBe("object")
      expect(jsonSchema.properties).toBeDefined()
      expect(jsonSchema.properties.name.type).toBe("string")
      expect(jsonSchema.properties.age.type).toBe("number")
      expect(jsonSchema.properties.active.type).toBe("boolean")
      expect(jsonSchema.properties.tags.type).toBe("array")
      // Should not leak top-level $schema
      expect(jsonSchema.$schema).toBeUndefined()
    })

    it("passes through plain JSON schema objects cleanly", () => {
      const plain = {
        type: "object",
        properties: { id: { type: "integer" } },
        required: ["id"],
      }
      const result = schemaToJsonSchema(plain)
      expect(result).toEqual(plain)
    })

    it("returns a safe empty object schema for null or undefined input", () => {
      expect(schemaToJsonSchema(null)).toEqual({ type: "object", properties: {} })
      expect(schemaToJsonSchema(undefined)).toEqual({ type: "object", properties: {} })
    })
  })

  // ── 2. JSON Extraction & Cleaning ─────────────────────────────────────────────

  describe("extractJsonObject", () => {
    it("returns object directly if input is already an object", () => {
      const obj = { foo: "bar" }
      expect(extractJsonObject(obj)).toBe(obj)
    })

    it("parses clean JSON strings", () => {
      const raw = '{"name": "Alice", "score": 98}'
      expect(extractJsonObject(raw)).toEqual({ name: "Alice", score: 98 })
    })

    it("strips markdown code fences (```json ... ```)", () => {
      const raw = '```json\n{"status": "ok", "count": 5}\n```'
      expect(extractJsonObject(raw)).toEqual({ status: "ok", count: 5 })
    })

    it("strips markdown code fences without language specifier (``` ... ```)", () => {
      const raw = '```\n{"active": true}\n```'
      expect(extractJsonObject(raw)).toEqual({ active: true })
    })

    it("extracts JSON surrounded by conversational prose", () => {
      const raw =
        'Here is the extracted information:\n{"user": "Bob", "role": "admin"}\nHope this helps!'
      expect(extractJsonObject(raw)).toEqual({ user: "Bob", role: "admin" })
    })

    it("extracts JSON arrays correctly", () => {
      const raw = '```json\n["apple", "banana", "cherry"]\n```'
      expect(extractJsonObject(raw)).toEqual(["apple", "banana", "cherry"])
    })

    it("throws an informative error if text contains no valid JSON", () => {
      expect(() => extractJsonObject("There is definitely no json here.")).toThrow(
        /Failed to extract valid JSON/,
      )
    })
  })

  // ── 3. Mock Synthesis for Local Dev / Testing ──────────────────────────────────

  describe("synthesizeMockFromSchema", () => {
    it("synthesizes valid mock values for all primitive types", () => {
      const schema = {
        type: "object",
        properties: {
          title: { type: "string" },
          count: { type: "number" },
          enabled: { type: "boolean" },
          items: { type: "array", items: { type: "string" } },
        },
      }

      const mock = synthesizeMockFromSchema(schema)
      expect(typeof mock.title).toBe("string")
      expect(typeof mock.count).toBe("number")
      expect(typeof mock.enabled).toBe("boolean")
      expect(Array.isArray(mock.items)).toBe(true)
    })

    it("generates mock object that satisfies Zod validation", () => {
      const UserSchema = z.object({
        name: z.string(),
        age: z.number(),
        isSubscribed: z.boolean(),
        skills: z.array(z.string()),
      })

      const jsonSchema = schemaToJsonSchema(UserSchema)
      const mock = synthesizeMockFromSchema(jsonSchema)
      const parsed = UserSchema.safeParse(mock)
      expect(parsed.success).toBe(true)
    })

    it("generates valid enum values for enum properties and enum arrays in Zod schemas", () => {
      const RoleSchema = z.object({
        role: z.enum(["admin", "editor", "viewer"]),
        permissions: z.array(z.enum(["read", "write", "delete"])),
      })

      const jsonSchema = schemaToJsonSchema(RoleSchema)
      const mock = synthesizeMockFromSchema(jsonSchema)
      expect(["admin", "editor", "viewer"]).toContain(mock.role)
      expect(Array.isArray(mock.permissions)).toBe(true)
      expect(mock.permissions.every((p: string) => ["read", "write", "delete"].includes(p))).toBe(
        true,
      )

      const parsed = RoleSchema.safeParse(mock)
      expect(parsed.success).toBe(true)
    })
  })

  // ── 4. generateObject with Cloudflare Binding ──────────────────────────────────

  describe("generateObject with mock Cloudflare AI binding", () => {
    it("calls ai.run with response_format json_schema and validates result", async () => {
      const ProfileSchema = z.object({
        fullName: z.string(),
        age: z.number(),
        tags: z.array(z.string()),
      })

      const runSpy = vi.fn().mockResolvedValue({
        response: JSON.stringify({
          fullName: "Sarah Connor",
          age: 35,
          tags: ["leader", "hero"],
        }),
        usage: { prompt_tokens: 25, completion_tokens: 30, total_tokens: 55 },
      })

      setCloudflareEnv({ AI: { run: runSpy } })

      const res = await generateObject({
        prompt: "Extract profile from text...",
        schema: ProfileSchema,
        schemaName: "user_profile",
      })

      // 1. Validated object
      expect(res.object).toEqual({
        fullName: "Sarah Connor",
        age: 35,
        tags: ["leader", "hero"],
      })
      // 2. Raw text preserved
      expect(res.text).toContain("Sarah Connor")
      // 3. Usage mapped
      expect(res.usage).toEqual({
        promptTokens: 25,
        completionTokens: 30,
        totalTokens: 55,
      })

      // 4. Verify AI run arguments
      expect(runSpy).toHaveBeenCalledOnce()
      const [model, options] = runSpy.mock.calls[0]
      expect(model).toBe("@cf/meta/llama-3.3-70b-instruct")
      expect(options.response_format.type).toBe("json_schema")
      expect(options.response_format.json_schema.name).toBe("user_profile")
      expect(options.response_format.json_schema.strict).toBe(true)
    })

    it("handles response wrapped in markdown code fences", async () => {
      const ResultSchema = z.object({
        sentiment: z.enum(["positive", "negative", "neutral"]),
        score: z.number(),
      })

      const runSpy = vi.fn().mockResolvedValue({
        response: '```json\n{\n  "sentiment": "positive",\n  "score": 0.95\n}\n```',
      })

      setCloudflareEnv({ AI: { run: runSpy } })

      const res = await generateObject({
        prompt: "Analyze sentiment",
        schema: ResultSchema,
      })

      expect(res.object).toEqual({ sentiment: "positive", score: 0.95 })
    })

    it("throws a clear error when response fails Zod schema validation", async () => {
      const StrictSchema = z.object({
        email: z.string().email(),
        age: z.number().min(18),
      })

      const runSpy = vi.fn().mockResolvedValue({
        response: JSON.stringify({
          email: "not-an-email",
          age: 12, // fails min(18)
        }),
      })

      setCloudflareEnv({ AI: { run: runSpy } })

      await expect(
        generateObject({
          prompt: "Extract user",
          schema: StrictSchema,
        }),
      ).rejects.toThrow(/Schema validation failed/)
    })

    it("supports plain JSON schema objects (without Zod)", async () => {
      const runSpy = vi.fn().mockResolvedValue({
        response: JSON.stringify({ city: "Tokyo", population: 14000000 }),
      })

      setCloudflareEnv({ AI: { run: runSpy } })

      const res = await generateObject<{ city: string; population: number }>({
        prompt: "Extract city stats",
        schema: {
          type: "object",
          properties: {
            city: { type: "string" },
            population: { type: "number" },
          },
          required: ["city", "population"],
        },
      })

      expect(res.object.city).toBe("Tokyo")
      expect(res.object.population).toBe(14000000)
    })

    it("supports tool_call extraction mode", async () => {
      const schema = z.object({
        action: z.string(),
        confidence: z.number(),
      })

      const runSpy = vi.fn().mockResolvedValue({
        tool_calls: [
          {
            name: "extract_action",
            arguments: { action: "restart_server", confidence: 0.99 },
          },
        ],
      })

      setCloudflareEnv({ AI: { run: runSpy } })

      const res = await generateObject({
        prompt: "What action should we take?",
        schema,
        schemaName: "extract_action",
        mode: "tool_call",
      })

      expect(res.object).toEqual({ action: "restart_server", confidence: 0.99 })
    })

    it("returns a synthesized mock object when no Cloudflare AI binding exists (dev fallback)", async () => {
      // Env has no AI binding
      setCloudflareEnv({})

      const Schema = z.object({
        productName: z.string(),
        price: z.number(),
        inStock: z.boolean(),
      })

      const res = await generateObject({
        prompt: "Generate a mock product",
        schema: Schema,
      })

      expect(res.object).toBeDefined()
      expect(typeof res.object.productName).toBe("string")
      expect(typeof res.object.price).toBe("number")
      expect(typeof res.object.inStock).toBe("boolean")
    })
  })

  // ── 5. Client Proxy (ai.generateObject) ───────────────────────────────────────

  describe("ai proxy & createAI integration", () => {
    it("ai.generateObject delegates seamlessly through createAI client", async () => {
      const runSpy = vi.fn().mockResolvedValue({
        response: JSON.stringify({ count: 42 }),
      })
      setCloudflareEnv({ AI: { run: runSpy } })

      const ai = createAI()
      const res = await ai.generateObject({
        prompt: "Get count",
        schema: z.object({ count: z.number() }),
      })

      expect(res.object.count).toBe(42)
    })
  })

  // ── 6. Function / Tool Calling in generateText ─────────────────────────────────

  describe("generateText with autonomous tool calling", () => {
    it("executes tools and returns final response in multi-step turn", async () => {
      const weatherTool = defineTool({
        name: "getWeather",
        description: "Get temperature for a city",
        parameters: {
          type: "object",
          properties: { city: { type: "string" } },
          required: ["city"],
        },
        async execute({ city }) {
          return { temperature: 22, condition: "Sunny", city }
        },
      })

      // Turn 1: Model issues a tool call
      // Turn 2: Model receives tool result and outputs final answer
      let callCount = 0
      const runSpy = vi.fn().mockImplementation(async (_model, opts) => {
        callCount++
        if (callCount === 1) {
          return {
            tool_calls: [
              {
                id: "call_abc",
                name: "getWeather",
                arguments: { city: "Paris" },
              },
            ],
          }
        }
        // Check that tool result was fed back
        const toolMsg = opts.messages.find((m: any) => m.role === "tool")
        expect(toolMsg).toBeDefined()
        expect(toolMsg.content).toContain("22")
        return {
          response: "The weather in Paris is sunny and 22 degrees.",
        }
      })

      setCloudflareEnv({ AI: { run: runSpy } })

      const answer = await generateText({
        prompt: "What is the weather in Paris?",
        tools: { getWeather: weatherTool },
      })

      expect(callCount).toBe(2)
      expect(answer).toBe("The weather in Paris is sunny and 22 degrees.")
    })

    it("stops after maxSteps if tool calls continue indefinitely", async () => {
      const pingTool = defineTool({
        name: "ping",
        description: "Ping tool",
        async execute() {
          return { pong: true }
        },
      })

      const runSpy = vi.fn().mockResolvedValue({
        tool_calls: [{ id: "call_1", name: "ping", arguments: {} }],
        response: "",
      })

      setCloudflareEnv({ AI: { run: runSpy } })

      await generateText({
        prompt: "Loop forever",
        tools: { ping: pingTool },
        maxSteps: 3,
      })

      // Must be capped at maxSteps=3
      expect(runSpy).toHaveBeenCalledTimes(3)
    })
  })
})
