import { describe, it, expect, beforeEach, vi } from "vite-plus/test"

import { setCloudflareEnv } from "../src/runtime/bindings"
import {
  defineWorkflow,
  useWorkflow,
  createWorkflowClient,
  parseDuration,
  clearWorkflowRegistry,
  setWorkflowFastForward,
  getWorkflowBinding,
} from "../src/runtime/server/utils/workflows"

describe("Cloudflare Workflows (defineWorkflow & Step Engine)", () => {
  beforeEach(() => {
    clearWorkflowRegistry()
    setWorkflowFastForward(true)
    setCloudflareEnv({})
  })

  // ── 1. Duration Parser ─────────────────────────────────────────────────────────

  describe("parseDuration", () => {
    it("parses numbers directly as milliseconds", () => {
      expect(parseDuration(1500)).toBe(1500)
      expect(parseDuration(0)).toBe(0)
      expect(parseDuration(-10)).toBe(0)
    })

    it("parses milliseconds", () => {
      expect(parseDuration("500ms")).toBe(500)
      expect(parseDuration("250 milliseconds")).toBe(250)
    })

    it("parses seconds", () => {
      expect(parseDuration("5s")).toBe(5000)
      expect(parseDuration("10 sec")).toBe(10000)
      expect(parseDuration("3 seconds")).toBe(3000)
      expect(parseDuration("1 second")).toBe(1000)
    })

    it("parses minutes", () => {
      expect(parseDuration("2m")).toBe(120000)
      expect(parseDuration("5 min")).toBe(300000)
      expect(parseDuration("1 minute")).toBe(60000)
    })

    it("parses hours", () => {
      expect(parseDuration("1h")).toBe(3600000)
      expect(parseDuration("2 hours")).toBe(7200000)
    })

    it("parses days", () => {
      expect(parseDuration("1d")).toBe(86400000)
      expect(parseDuration("3 days")).toBe(259200000)
    })

    it("handles invalid or empty strings gracefully", () => {
      expect(parseDuration("")).toBe(0)
      expect(parseDuration("invalid")).toBe(0)
    })
  })

  // ── 2. defineWorkflow & Durable Step Replay ───────────────────────────────────

  describe("defineWorkflow with Step Engine", () => {
    it("executes steps sequentially and returns final output", async () => {
      let step1Executed = 0
      let step2Executed = 0

      defineWorkflow({
        name: "test-pipeline",
        async run(event, step) {
          const user = await step.do("get-user", async () => {
            step1Executed++
            return { id: event.payload.userId, name: "Alice" }
          })

          const account = await step.do("create-account", async () => {
            step2Executed++
            return { accountId: `acc_${user.id}`, balance: 100 }
          })

          return { user, account }
        },
      })

      const client = useWorkflow("test-pipeline")
      const instance = await client.create({ params: { userId: "user_42" } })

      // Wait a tick for local async execution to complete
      await new Promise((r) => setTimeout(r, 50))

      const status = await client.status(instance.id)
      expect(status.status).toBe("complete")
      expect(status.output).toEqual({
        user: { id: "user_42", name: "Alice" },
        account: { accountId: "acc_user_42", balance: 100 },
      })
      expect(step1Executed).toBe(1)
      expect(step2Executed).toBe(1)
    })

    it("replays completed steps without re-executing their callbacks (durable cache)", async () => {
      let runCount = 0

      defineWorkflow({
        name: "replay-workflow",
        async run(event, step) {
          return await step.do("expensive-calculation", async () => {
            runCount++
            return 42 * 2
          })
        },
      })

      const client = useWorkflow("replay-workflow")
      const instance = await client.create({ params: {} })

      await new Promise((r) => setTimeout(r, 30))

      const status = await client.status(instance.id)
      expect(status.status).toBe("complete")
      expect(status.output).toBe(84)
      expect(runCount).toBe(1)
    })
  })

  // ── 3. Retries & Exponential Backoff ──────────────────────────────────────────

  describe("Step Retries", () => {
    it("retries a failing step up to retry limit and succeeds if error resolves", async () => {
      let attempts = 0

      defineWorkflow({
        name: "retry-success",
        async run(event, step) {
          return await step.do(
            "unreliable-api",
            {
              retries: { limit: 3, delay: 5, backoff: "constant" },
            },
            async () => {
              attempts++
              if (attempts < 3) {
                throw new Error("Temporary network glitch")
              }
              return "recovered!"
            },
          )
        },
      })

      const client = useWorkflow("retry-success")
      const instance = await client.create()

      await new Promise((r) => setTimeout(r, 80))

      const status = await client.status(instance.id)
      expect(status.status).toBe("complete")
      expect(status.output).toBe("recovered!")
      expect(attempts).toBe(3)
    })

    it("fails with errored status if all retries are exhausted", async () => {
      let attempts = 0

      defineWorkflow({
        name: "retry-fail",
        async run(event, step) {
          return await step.do(
            "always-failing",
            {
              retries: { limit: 2, delay: 5 },
            },
            async () => {
              attempts++
              throw new Error("Fatal third-party error")
            },
          )
        },
      })

      const client = useWorkflow("retry-fail")
      const instance = await client.create()

      await new Promise((r) => setTimeout(r, 60))

      const status = await client.status(instance.id)
      expect(status.status).toBe("errored")
      expect(status.error).toContain("Fatal third-party error")
      expect(attempts).toBe(2)
    })
  })

  // ── 4. Timeouts ───────────────────────────────────────────────────────────────

  describe("Step Timeout", () => {
    it("aborts a step if execution exceeds timeout limit", async () => {
      defineWorkflow({
        name: "timeout-workflow",
        async run(event, step) {
          return await step.do(
            "slow-operation",
            {
              timeout: 20, // 20ms
            },
            async () => {
              await new Promise((r) => setTimeout(r, 100)) // takes 100ms
              return "done"
            },
          )
        },
      })

      const client = useWorkflow("timeout-workflow")
      const instance = await client.create()

      await new Promise((r) => setTimeout(r, 60))

      const status = await client.status(instance.id)
      expect(status.status).toBe("errored")
      expect(status.error).toContain("timed out after 20ms")
    })
  })

  // ── 5. Sleep & SleepUntil ─────────────────────────────────────────────────────

  describe("Sleep & SleepUntil", () => {
    it("handles step.sleep and records step completion", async () => {
      let afterSleep = false

      defineWorkflow({
        name: "sleep-workflow",
        async run(event, step) {
          await step.sleep("wait-a-bit", "5 minutes")
          afterSleep = true
          return { wokeUp: true }
        },
      })

      const client = useWorkflow("sleep-workflow")
      const instance = await client.create()

      await new Promise((r) => setTimeout(r, 30))

      const status = await client.status(instance.id)
      expect(status.status).toBe("complete")
      expect(status.output).toEqual({ wokeUp: true })
      expect(afterSleep).toBe(true)
    })

    it("handles step.sleepUntil with target Date", async () => {
      let reached = false

      defineWorkflow({
        name: "sleep-until-workflow",
        async run(event, step) {
          const target = new Date(Date.now() + 1000)
          await step.sleepUntil("wait-until-date", target)
          reached = true
          return "ok"
        },
      })

      const client = useWorkflow("sleep-until-workflow")
      const instance = await client.create()

      await new Promise((r) => setTimeout(r, 30))

      const status = await client.status(instance.id)
      expect(status.status).toBe("complete")
      expect(status.output).toBe("ok")
      expect(reached).toBe(true)
    })
  })

  // ── 6. Client Lifecycle (pause, resume, restart, terminate) ───────────────────

  describe("WorkflowClient lifecycle controls", () => {
    it("supports pause, resume, and terminate", async () => {
      defineWorkflow({
        name: "lifecycle-wf",
        async run(event, step) {
          await new Promise((r) => setTimeout(r, 80))
          return "result"
        },
      })

      const client = useWorkflow("lifecycle-wf")
      const instance = await client.create()

      await client.pause(instance.id)
      let status = await client.status(instance.id)
      expect(status.status).toBe("paused")

      await client.resume(instance.id)
      status = await client.status(instance.id)
      expect(status.status).toBe("running")

      await client.terminate(instance.id)
      status = await client.status(instance.id)
      expect(status.status).toBe("terminated")
    })

    it("supports restarting an instance from the beginning", async () => {
      let runs = 0

      defineWorkflow({
        name: "restart-wf",
        async run(event, step) {
          runs++
          return `run_${runs}`
        },
      })

      const client = useWorkflow("restart-wf")
      const instance = await client.create()

      await new Promise((r) => setTimeout(r, 30))
      let status = await client.status(instance.id)
      expect(status.output).toBe("run_1")

      await client.restart(instance.id)
      await new Promise((r) => setTimeout(r, 30))
      status = await client.status(instance.id)
      expect(status.output).toBe("run_2")
      expect(runs).toBe(2)
    })
  })

  // ── 7. Native Cloudflare Binding Mock ─────────────────────────────────────────

  describe("Native Cloudflare Workflows Binding Integration", () => {
    it("delegates to native binding when present in environment", async () => {
      const mockInstance = {
        id: "cf_inst_123",
        status: vi.fn().mockResolvedValue({ status: "running", output: undefined }),
        pause: vi.fn().mockResolvedValue(undefined),
        resume: vi.fn().mockResolvedValue(undefined),
        terminate: vi.fn().mockResolvedValue(undefined),
      }

      const mockBinding = {
        create: vi.fn().mockResolvedValue(mockInstance),
        get: vi.fn().mockResolvedValue(mockInstance),
      }

      setCloudflareEnv({
        MY_WORKFLOW: mockBinding,
      })

      const client = useWorkflow("MY_WORKFLOW")
      const instance = await client.create({ id: "custom_id", params: { foo: "bar" } })

      expect(mockBinding.create).toHaveBeenCalledWith({ id: "custom_id", params: { foo: "bar" } })
      expect(instance.id).toBe("cf_inst_123")
      expect(instance.status).toBe("running")

      await client.pause(instance.id)
      expect(mockInstance.pause).toHaveBeenCalled()

      await client.terminate(instance.id)
      expect(mockInstance.terminate).toHaveBeenCalled()
    })
  })
})
