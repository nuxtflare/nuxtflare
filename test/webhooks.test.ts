import { describe, expect, it, vi } from "vite-plus/test"

import {
  defineWebhook,
  deliverWebhook,
  emitWebhook,
  signWebhookPayload,
  verifyOutboundWebhookSignature,
} from "../src/runtime/server/utils/webhooks"

describe("Outbound Webhooks", () => {
  it("applies defaults via defineWebhook", () => {
    const def = defineWebhook({ event: "order.created" })
    expect(def).toEqual({
      event: "order.created",
      retries: 5,
      timeout: 10_000,
      signatureHeader: "X-Flare-Signature",
    })
  })

  it("signs and verifies webhook payloads with replay protection", async () => {
    const rawBody = JSON.stringify({ id: "wh_1", event: "order.created", data: { total: 42 } })
    const secret = "whsec_test_secret"
    const nowSec = 1_700_000_000

    const signed = await signWebhookPayload(rawBody, secret, nowSec)
    expect(signed.header).toMatch(/^t=1700000000,v1=[a-f0-9]{64}$/)

    expect(await verifyOutboundWebhookSignature(rawBody, signed.header, secret, { nowSec })).toBe(
      true,
    )
    expect(
      await verifyOutboundWebhookSignature(rawBody, signed.header, "wrong_secret", { nowSec }),
    ).toBe(false)
    expect(
      await verifyOutboundWebhookSignature(`${rawBody} `, signed.header, secret, { nowSec }),
    ).toBe(false)
    expect(
      await verifyOutboundWebhookSignature(rawBody, signed.header, secret, {
        nowSec: nowSec + 301,
        toleranceSec: 300,
      }),
    ).toBe(false)
  })

  it("delivers signed POST requests via deliverWebhook", async () => {
    const mockFetch = vi.fn(async () => new Response("ok", { status: 200 }))
    const res = await deliverWebhook(
      {
        id: "wh_delivery_1",
        event: "user.created",
        timestamp: 1_700_000_000,
        data: { userId: "usr_1" },
        targetUrl: "https://example.com/webhooks",
        secret: "whsec_123",
      },
      mockFetch as unknown as typeof fetch,
    )

    expect(res.ok).toBe(true)
    expect(res.status).toBe(200)
    expect(mockFetch).toHaveBeenCalledTimes(1)

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    const headers = init.headers as Record<string, string>
    expect(headers["X-Flare-Event"]).toBe("user.created")
    expect(headers["X-Flare-Delivery"]).toBe("wh_delivery_1")
    expect(headers["X-Flare-Signature"]).toMatch(/^t=1700000000,v1=[a-f0-9]{64}$/)
    expect(
      await verifyOutboundWebhookSignature(
        String(init.body),
        headers["X-Flare-Signature"]!,
        "whsec_123",
        {
          nowSec: 1_700_000_000,
        },
      ),
    ).toBe(true)
  })

  it("enqueues deliveries when queue binding is provided to emitWebhook", async () => {
    const send = vi.fn(async () => {})
    const res = await emitWebhook(
      "invoice.paid",
      { invoiceId: "inv_1" },
      {
        id: "wh_q_1",
        targetUrl: "https://example.com/hook",
        secret: "whsec_q",
        queue: { send },
      },
    )

    expect(res).toEqual({ id: "wh_q_1", queued: true })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "flare:webhook",
        delivery: expect.objectContaining({
          id: "wh_q_1",
          event: "invoice.paid",
          targetUrl: "https://example.com/hook",
        }),
      }),
    )
  })
})
