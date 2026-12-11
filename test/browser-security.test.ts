import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import {
  assertSafeBrowserUrl,
  captureScreenshot,
  generatePdf,
  crawlPage,
} from "../src/runtime/server/utils/browser-utils"

describe("Browser Rendering Security & SSRF Hardening", () => {
  const originalGetAuthSession = (globalThis as any).getAuthSession

  beforeEach(() => {
    ;(globalThis as any).getAuthSession = async (event: any) => event?.context?._session || null
  })

  afterEach(() => {
    ;(globalThis as any).getAuthSession = originalGetAuthSession
  })

  describe("SSRF URL Validation (assertSafeBrowserUrl)", () => {
    it("rejects non-http/https URL schemes", () => {
      expect(() => assertSafeBrowserUrl("file:///etc/passwd")).toThrow(/Forbidden URL scheme/i)
      expect(() => assertSafeBrowserUrl("javascript:alert(1)")).toThrow(/Forbidden URL scheme/i)
      expect(() => assertSafeBrowserUrl("data:text/html,<script></script>")).toThrow(
        /Forbidden URL scheme/i,
      )
      expect(() => assertSafeBrowserUrl("gopher://127.0.0.1:70/")).toThrow(/Forbidden URL scheme/i)
    })

    it("rejects loopback and local hostnames", () => {
      expect(() => assertSafeBrowserUrl("http://localhost:3000")).toThrow(/SSRF protection/i)
      expect(() => assertSafeBrowserUrl("http://sub.localhost/")).toThrow(/SSRF protection/i)
      expect(() => assertSafeBrowserUrl("http://service.local/")).toThrow(/SSRF protection/i)
      expect(() => assertSafeBrowserUrl("http://internal.service.internal/")).toThrow(
        /SSRF protection/i,
      )
      expect(() => assertSafeBrowserUrl("http://intranet/")).toThrow(
        /SSRF protection: Navigation to unqualified/i,
      )
    })

    it("rejects cloud metadata services", () => {
      expect(() => assertSafeBrowserUrl("http://169.254.169.254/latest/meta-data/")).toThrow(
        /SSRF protection/i,
      )
      expect(() =>
        assertSafeBrowserUrl("http://metadata.google.internal/computeMetadata/v1/"),
      ).toThrow(/SSRF protection/i)
    })

    it("rejects private IPv4 networks (RFC 1918, loopback, zero)", () => {
      // Loopback
      expect(() => assertSafeBrowserUrl("http://127.0.0.1:8787/")).toThrow(/SSRF protection/i)
      expect(() => assertSafeBrowserUrl("http://127.0.1.1/")).toThrow(/SSRF protection/i)
      // Pure integer IP (2130706433 == 127.0.0.1)
      expect(() => assertSafeBrowserUrl("http://2130706433/")).toThrow(/SSRF protection/i)

      // 10.0.0.0/8
      expect(() => assertSafeBrowserUrl("http://10.0.0.1/admin")).toThrow(/SSRF protection/i)
      expect(() => assertSafeBrowserUrl("http://10.255.255.254/")).toThrow(/SSRF protection/i)

      // 172.16.0.0/12
      expect(() => assertSafeBrowserUrl("http://172.16.0.1/")).toThrow(/SSRF protection/i)
      expect(() => assertSafeBrowserUrl("http://172.31.255.254/")).toThrow(/SSRF protection/i)

      // 192.168.0.0/16
      expect(() => assertSafeBrowserUrl("http://192.168.1.1/")).toThrow(/SSRF protection/i)

      // 0.0.0.0
      expect(() => assertSafeBrowserUrl("http://0.0.0.0:8080/")).toThrow(/SSRF protection/i)
    })

    it("rejects private/local IPv6 addresses", () => {
      expect(() => assertSafeBrowserUrl("http://[::1]/")).toThrow(/SSRF protection/i)
      expect(() => assertSafeBrowserUrl("http://[fe80::1]/")).toThrow(/SSRF protection/i)
      expect(() => assertSafeBrowserUrl("http://[fc00::1]/")).toThrow(/SSRF protection/i)
    })

    it("allows valid public URLs", () => {
      expect(() => assertSafeBrowserUrl("https://example.com")).not.toThrow()
      expect(() => assertSafeBrowserUrl("https://cloudflare.com/docs")).not.toThrow()
      expect(() => assertSafeBrowserUrl("http://8.8.8.8/")).not.toThrow()
    })
  })

  describe("Browser Utilities SSRF Enforcement", () => {
    it("captureScreenshot rejects private loopback URL", async () => {
      await expect(captureScreenshot("http://127.0.0.1:8787/secrets")).rejects.toMatchObject({
        statusCode: 400,
      })
    })

    it("generatePdf rejects metadata URL", async () => {
      await expect(generatePdf("http://169.254.169.254/latest/user-data")).rejects.toMatchObject({
        statusCode: 400,
      })
    })

    it("crawlPage rejects intranet target", async () => {
      await expect(crawlPage("http://intranet/wiki")).rejects.toMatchObject({
        statusCode: 400,
      })
    })
  })
})
