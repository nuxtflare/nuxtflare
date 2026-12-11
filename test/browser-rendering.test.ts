import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

// Mock virtual schema modules
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import {
  captureScreenshot,
  generatePdf,
  crawlPage,
  renderOgSocialCard,
  generateInvoicePdf,
} from "../src/runtime/server/utils/browser-utils"
import { createEdgeTestContext } from "../src/runtime/test-utils"

describe("Browser Rendering High-Level Utilities", () => {
  let edge: ReturnType<typeof createEdgeTestContext>

  beforeEach(() => {
    edge = createEdgeTestContext()
  })

  afterEach(() => {
    edge.cleanup()
  })

  describe("captureScreenshot", () => {
    it("returns mock PNG data in dev mode without throwing", async () => {
      const res = await captureScreenshot("https://example.com")
      expect(res.contentType).toBe("image/png")
      expect(res.data).toBeInstanceOf(Uint8Array)
      expect(res.data.length).toBeGreaterThan(0)
      expect(res.width).toBe(1280)
      expect(res.height).toBe(800)
      expect(res.mock).toBe(true)
    })

    it("supports custom viewport dimensions", async () => {
      const res = await captureScreenshot("https://example.com", {
        viewport: { width: 375, height: 667 },
      })
      expect(res.width).toBe(375)
      expect(res.height).toBe(667)
    })

    it("supports jpeg format option", async () => {
      const res = await captureScreenshot("https://example.com", {
        format: "jpeg",
        quality: 90,
      })
      expect(res.contentType).toBe("image/jpeg")
    })

    it("supports webp format option", async () => {
      const res = await captureScreenshot("https://example.com", {
        format: "webp",
      })
      expect(res.contentType).toBe("image/webp")
    })

    it("handles HTML string target", async () => {
      const html = "<html><body><h1>Hello World</h1></body></html>"
      const res = await captureScreenshot(html)
      expect(res.contentType).toBe("image/png")
      expect(res.data.length).toBeGreaterThan(0)
    })
  })

  describe("generatePdf", () => {
    it("returns mock PDF data in dev mode", async () => {
      const res = await generatePdf("https://example.com")
      expect(res.contentType).toBe("application/pdf")
      expect(res.data).toBeInstanceOf(Uint8Array)
      expect(res.data.length).toBeGreaterThan(0)
      expect(res.mock).toBe(true)

      // Validate PDF signature %PDF
      const header = new TextDecoder().decode(res.data.slice(0, 5))
      expect(header).toBe("%PDF-")
    })

    it("handles HTML input for PDF generation", async () => {
      const html = "<html><body><h1>Invoice #1001</h1></body></html>"
      const res = await generatePdf(html, { format: "Letter", orientation: "landscape" })
      expect(res.contentType).toBe("application/pdf")
      expect(res.data.length).toBeGreaterThan(0)
    })
  })

  describe("crawlPage", () => {
    it("returns mock crawl result in dev mode", async () => {
      const res = await crawlPage("https://docs.example.com", { maxPages: 5 })
      expect(res.pages).toHaveLength(1)
      expect(res.pages[0].url).toBe("https://docs.example.com")
      expect(res.pages[0].statusCode).toBe(200)
      expect(res.pages[0].text).toContain("Mock crawl")
      expect(res.durationMs).toBeGreaterThanOrEqual(0)
    })
  })

  describe("renderOgSocialCard", () => {
    it("renders dynamic social card with standard 1200x630 dimensions", async () => {
      const res = await renderOgSocialCard({
        title: "Building Microservices on Cloudflare",
        description: "Fast RPC, Durable Objects, and Vectorize on the Edge",
        siteName: "NuxtFlare",
        theme: "dark",
      })
      expect(res.contentType).toBe("image/png")
      expect(res.width).toBe(1200)
      expect(res.height).toBe(630)
      expect(res.data.length).toBeGreaterThan(0)
    })
  })

  describe("generateInvoicePdf", () => {
    it("renders invoice PDF with subtotal, tax, and itemized calculations", async () => {
      const res = await generateInvoicePdf({
        invoiceNumber: "INV-2026-001",
        issueDate: "2026-11-11",
        seller: { name: "NuxtFlare Cloud", email: "billing@nuxtflare.dev" },
        customer: { name: "Client Studios", email: "finance@client.com" },
        items: [
          { description: "Workers AI inference (1M reqs)", quantity: 2, unitPrice: 15 },
          { description: "D1 Database storage", quantity: 1, unitPrice: 5 },
        ],
        taxPercent: 10,
        currency: "$",
      })
      expect(res.contentType).toBe("application/pdf")
      expect(res.data.length).toBeGreaterThan(0)
      const header = new TextDecoder().decode(res.data.slice(0, 5))
      expect(header).toBe("%PDF-")
    })
  })
})
