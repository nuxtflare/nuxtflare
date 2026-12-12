import { describe, expect, it, vi } from "vite-plus/test"

import { createRequestLog, useLog } from "../src/runtime/server/utils/logger"

describe("Structured Request Logger", () => {
  it("builds wide-event logs with derived level, userId, tenantId, and error", () => {
    const captured: any[] = []
    const log = createRequestLog(
      { reqId: "req_123", method: "POST", route: "/api/orders", country: "US" },
      (entry) => captured.push(entry),
    )

    log.set({ userId: "usr_1", tenantId: "org_2", plan: "pro", itemsCount: 3 })
    const okEntry = log.flush({ status: 201 })
    expect(okEntry.level).toBe("info")
    expect(okEntry.status).toBe(201)
    expect(okEntry.userId).toBe("usr_1")
    expect(okEntry.tenantId).toBe("org_2")
    expect(okEntry.country).toBe("US")
    expect(okEntry.meta).toEqual({ plan: "pro", itemsCount: 3 })
    expect(captured).toHaveLength(1)

    const warnEntry = log.build({ status: 404 })
    expect(warnEntry.level).toBe("warn")

    log.error(new Error("D1_ERROR: constraint failed"))
    const errEntry = log.build({ status: 500 })
    expect(errEntry.level).toBe("error")
    expect(errEntry.error?.name).toBe("Error")
    expect(errEntry.error?.message).toBe("D1_ERROR: constraint failed")
    expect(errEntry.error?.stack).toBeTruthy()
  })

  it("reuses the same logger instance on an event via useLog(event)", () => {
    const event = {
      node: {
        req: {
          method: "GET",
          url: "/api/posts?limit=10",
          headers: { "cf-ray": "ray_abc", "cf-ipcountry": "DE" },
        },
      },
      context: {
        auth: { user: { id: "usr_42" } },
        tenant: { id: "org_99" },
      },
    }

    const log1 = useLog(event)
    log1.set({ cacheHit: true })
    const log2 = useLog(event)

    expect(log2).toBe(log1)
    const built = log2.build({ status: 200 })
    expect(built.reqId).toBe("ray_abc")
    expect(built.route).toBe("/api/posts")
    expect(built.userId).toBe("usr_42")
    expect(built.tenantId).toBe("org_99")
    expect(built.country).toBe("DE")
    expect(built.meta).toEqual({ cacheHit: true })
  })

  it("flushes structured JSON to console when no custom sink is provided", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const log = createRequestLog({ method: "GET", route: "/api/boom" })
      log.error("boom")
      log.flush({ status: 500 })
      expect(spy).toHaveBeenCalledTimes(1)
      const parsed = JSON.parse(spy.mock.calls[0]![0] as string)
      expect(parsed.level).toBe("error")
      expect(parsed.route).toBe("/api/boom")
      expect(parsed.error.message).toBe("boom")
    } finally {
      spy.mockRestore()
    }
  })
})
