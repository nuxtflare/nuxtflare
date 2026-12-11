/**
 * Cloudflare Browser Rendering High-Level Utilities
 *
 * Provides ergonomic wrappers around the Cloudflare Browser Rendering binding for the most common
 * headless-browser operations: screenshot, PDF generation, and page crawling. Each function
 * gracefully falls back to a minimal dev-mode stub when the BROWSER binding is not available.
 */

import { createError } from "nuxt/server"

import { getCloudflareEnv } from "../../bindings"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ImageFormat = "png" | "jpeg" | "webp"

export interface ScreenshotOptions {
  /** Output image format. Defaults to "png". */
  format?: ImageFormat
  /** JPEG/WebP quality 0-100. Only used when format is "jpeg" or "webp". Default 85. */
  quality?: number
  /** Viewport dimensions. Default 1280×800. */
  viewport?: { width?: number; height?: number }
  /** Capture the full scrollable page. Default false. */
  fullPage?: boolean
  /** Wait until this network state before screenshot. Default "networkidle0". */
  waitUntil?: "load" | "domcontentloaded" | "networkidle0" | "networkidle2"
  /** Extra milliseconds to wait after page load. Default 0. */
  waitMs?: number
  /** CSS selector to clip the screenshot to. */
  selector?: string
  /** Custom HTTP headers to include on the navigated request. */
  headers?: Record<string, string>
  /** Whether to block ads / trackers. Default false. */
  blockAds?: boolean
  /** Name of the BROWSER binding override. */
  bindingName?: string
}

export interface PdfOptions {
  /** Paper format. Default "A4". */
  format?: "A4" | "Letter" | "Legal" | "Tabloid" | "A3" | "A5"
  /** Page orientation. Default "portrait". */
  orientation?: "portrait" | "landscape"
  /** Page margins in CSS units. Default "1cm" for all sides. */
  margin?: { top?: string; right?: string; bottom?: string; left?: string }
  /** Print background graphics/colors. Default true. */
  printBackground?: boolean
  /** Display header/footer. Default false. */
  displayHeaderFooter?: boolean
  /** HTML template for the page header. */
  headerTemplate?: string
  /** HTML template for the page footer. */
  footerTemplate?: string
  /** Wait until network state. Default "networkidle0". */
  waitUntil?: "load" | "domcontentloaded" | "networkidle0" | "networkidle2"
  /** Extra milliseconds to wait after page load. Default 0. */
  waitMs?: number
  /** Name of the BROWSER binding override. */
  bindingName?: string
}

export interface OgSocialCardOptions extends Omit<ScreenshotOptions, "viewport"> {
  /** Page or card title */
  title: string
  /** Subtitle or description */
  description?: string
  /** Brand or site name (e.g. "NuxtFlare", "My SaaS") */
  siteName?: string
  /** Theme color / accent hex (default: "#3b82f6") */
  themeColor?: string
  /** Background theme: "dark" | "light" | "gradient" (default: "dark") */
  theme?: "dark" | "light" | "gradient"
  /** Custom logo URL or SVG string */
  logoUrl?: string
  /** Custom author or user avatar */
  author?: { name?: string; avatarUrl?: string; handle?: string }
  /** Viewport dimensions (default: 1200×630 standard OG social card) */
  viewport?: { width?: number; height?: number }
}

export interface InvoiceItem {
  description: string
  quantity: number
  unitPrice: number
  total?: number
}

export interface GenerateInvoiceOptions extends Omit<
  PdfOptions,
  "headerTemplate" | "footerTemplate"
> {
  invoiceNumber: string
  issueDate: string
  dueDate?: string
  seller: {
    name: string
    address?: string
    email?: string
    vatId?: string
    logoUrl?: string
  }
  customer: {
    name: string
    address?: string
    email?: string
    vatId?: string
  }
  items: InvoiceItem[]
  currency?: string
  taxPercent?: number
  notes?: string
}

export interface CrawlOptions {
  /** Selector for links to follow. Default "a[href]". */
  linkSelector?: string
  /** Maximum pages to visit (including root). Default 10. */
  maxPages?: number
  /** Stay within the same origin. Default true. */
  sameOrigin?: boolean
  /** Wait until network state per page. Default "networkidle0". */
  waitUntil?: "load" | "domcontentloaded" | "networkidle0" | "networkidle2"
  /** Name of the BROWSER binding override. */
  bindingName?: string
}

export interface CrawledPage {
  url: string
  title: string
  text: string
  links: string[]
  statusCode?: number
  error?: string
}

export interface CrawlResult {
  pages: CrawledPage[]
  durationMs: number
}

export interface ScreenshotResult {
  /** Raw image bytes. */
  data: Uint8Array
  /** MIME type, e.g. "image/png". */
  contentType: string
  /** Width of the captured image. */
  width: number
  /** Height of the captured image. */
  height: number
  /** Whether this was produced by the dev-mode mock (no real browser). */
  mock?: boolean
}

export interface PdfResult {
  /** Raw PDF bytes. */
  data: Uint8Array
  /** MIME type — always "application/pdf". */
  contentType: "application/pdf"
  /** Whether this was produced by the dev-mode mock (no real browser). */
  mock?: boolean
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getBrowserBinding(name = "BROWSER"): any | null {
  try {
    const env = getCloudflareEnv()
    const binding = env?.[name]
    // If it's a test harness mock with `_isMock: true`, don't pass to real puppeteer
    if (binding && binding._isMock) {
      return null
    }
    return binding ?? null
  } catch {
    return null
  }
}

async function loadPuppeteer(): Promise<any | null> {
  try {
    // Dynamic import with variable specifier prevents rollup/vite from statically analyzing and bundling @cloudflare/puppeteer
    const modName = "@cloudflare/puppeteer"
    // @ts-ignore — optional peer dependency
    const mod = await import(/* @vite-ignore */ modName)
    return mod.default || mod
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Dev-mode mock stubs
// ---------------------------------------------------------------------------

/** Minimal valid 1×1 PNG (67 bytes) used as a dev-mode fallback image. Base64: 1×1 transparent PNG. */
const MOCK_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

/** Minimal valid PDF bytes for dev-mode fallback. */
function buildMockPdf(): Uint8Array {
  const body =
    "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
    "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/MediaBox[0 0 595 842]/Parent 2 0 R>>endobj\n" +
    "xref\n0 4\n0000000000 65535 f\r\n0000000009 00000 n\r\n0000000058 00000 n\r\n0000000115 00000 n\r\n" +
    "trailer<</Size 4/Root 1 0 R>>\nstartxref\n190\n%%EOF"
  return new TextEncoder().encode(body)
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

// ---------------------------------------------------------------------------
// SSRF & Target Validation
// ---------------------------------------------------------------------------

/** Detects whether a string target is inline HTML rather than a URL. */
export function isHtmlTarget(input: string): boolean {
  const trimmed = (input || "").trim()
  return /^\s*<!?[a-z]/i.test(trimmed) || trimmed.startsWith("<")
}

/** Parses an IPv4 representation in standard decimal, dotted-decimal, octal, or hex format. */
function parseIpv4(host: string): [number, number, number, number] | null {
  // Pure integer (e.g. 2130706433 -> 127.0.0.1)
  if (/^\d+$/.test(host)) {
    const num = Number(host)
    if (num >= 0 && num <= 0xffffffff) {
      return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255]
    }
    return null
  }

  const parts = host.split(".")
  if (parts.length >= 1 && parts.length <= 4) {
    const octets: number[] = []
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      let val: number
      if (/^0x[0-9a-f]+$/i.test(p)) {
        val = parseInt(p, 16)
      } else if (/^0[0-7]+$/.test(p)) {
        val = parseInt(p, 8)
      } else if (/^\d+$/.test(p)) {
        val = parseInt(p, 10)
      } else {
        return null
      }
      if (isNaN(val) || val < 0) return null
      octets.push(val)
    }

    if (octets.length === 4) {
      if (octets.every((o) => o <= 255)) {
        return octets as [number, number, number, number]
      }
    } else if (octets.length === 2) {
      if (octets[0] <= 255 && octets[1] <= 0xffffff) {
        return [octets[0], (octets[1] >>> 16) & 255, (octets[1] >>> 8) & 255, octets[1] & 255]
      }
    } else if (octets.length === 1) {
      const num = octets[0]
      if (num <= 0xffffffff) {
        return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255]
      }
    }
  }
  return null
}

/**
 * Validates a browser target URL against Server-Side Request Forgery (SSRF) and protocol injection.
 * Throws 400 Bad Request if the target URL is invalid, uses a forbidden scheme, or points to
 * private/internal networks.
 */
export function assertSafeBrowserUrl(url: string): URL {
  if (!url || typeof url !== "string" || !url.trim()) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Target URL cannot be empty.",
    })
  }

  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: `Invalid browser target URL: "${url}"`,
    })
  }

  // Enforce http/https schemes only
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: `Forbidden URL scheme "${parsed.protocol}". Only http: and https: protocols are permitted for browser rendering.`,
    })
  }

  const hostname = parsed.hostname.toLowerCase().trim()

  // 1. Localhost and local domain suffixes
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".lan") ||
    hostname.endsWith(".home.arpa")
  ) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: `SSRF protection: Navigation to internal/local hostname "${hostname}" is forbidden.`,
    })
  }

  // 2. Unqualified single-word hostnames (e.g. "intranet", "metadata", "db")
  if (!hostname.includes(".") && !hostname.includes(":")) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: `SSRF protection: Navigation to unqualified internal hostname "${hostname}" is forbidden.`,
    })
  }

  // 3. Known cloud metadata hostnames
  if (
    hostname === "metadata.google.internal" ||
    hostname === "instance-data" ||
    hostname === "metadata"
  ) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "SSRF protection: Navigation to cloud metadata services is forbidden.",
    })
  }

  // 4. IPv4 Private, loopback, link-local, and reserved ranges
  const ipv4 = parseIpv4(hostname)
  if (ipv4) {
    const [a, b, c] = ipv4
    const isPrivate =
      a === 0 || // 0.0.0.0/8 (Current network)
      a === 10 || // 10.0.0.0/8 (Private)
      a === 127 || // 127.0.0.0/8 (Loopback)
      (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 (CGNAT)
      (a === 169 && b === 254) || // 169.254.0.0/16 (Link-local & metadata)
      (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 (Private)
      (a === 192 && b === 168) || // 192.168.0.0/16 (Private)
      (a === 192 && b === 0 && c === 2) || // 192.0.2.0/24 (TEST-NET-1)
      (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15 (Benchmarking)
      (a === 198 && b === 51 && c === 100) || // 198.51.100.0/24 (TEST-NET-2)
      (a === 203 && b === 0 && c === 113) || // 203.0.113.0/24 (TEST-NET-3)
      a >= 224 // 224.0.0.0/4 (Multicast / Reserved / Broadcast)

    if (isPrivate) {
      throw createError({
        statusCode: 400,
        statusMessage: "Bad Request",
        message: `SSRF protection: Navigation to private/reserved IP address "${hostname}" is forbidden.`,
      })
    }
  }

  // 5. IPv6 Private, loopback, and link-local ranges
  const cleanV6 = hostname.replace(/^\[/, "").replace(/\]$/, "").toLowerCase()
  if (
    cleanV6 === "::1" ||
    cleanV6 === "::" ||
    cleanV6.startsWith("fe80:") ||
    cleanV6.startsWith("fc") ||
    cleanV6.startsWith("fd") ||
    cleanV6.startsWith("::ffff:127.") ||
    cleanV6.startsWith("::ffff:10.") ||
    cleanV6.startsWith("::ffff:172.") ||
    cleanV6.startsWith("::ffff:192.168.") ||
    cleanV6.startsWith("::ffff:169.254.") ||
    cleanV6.startsWith("::ffff:0.")
  ) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: `SSRF protection: Navigation to private/local IPv6 address "${hostname}" is forbidden.`,
    })
  }

  return parsed
}

// ---------------------------------------------------------------------------
// captureScreenshot
// ---------------------------------------------------------------------------

/**
 * Captures a screenshot of a URL or inline HTML string using Cloudflare Browser Rendering.
 *
 * Falls back to a minimal mock PNG in development when the BROWSER binding is unavailable.
 *
 * @example
 *   // In a server route
 *   const { data, contentType } = await captureScreenshot("https://example.com")
 *   return new Response(data, { headers: { "Content-Type": contentType } })
 */
export async function captureScreenshot(
  urlOrHtml: string,
  options: ScreenshotOptions = {},
): Promise<ScreenshotResult> {
  if (!isHtmlTarget(urlOrHtml)) {
    assertSafeBrowserUrl(urlOrHtml)
  }
  const {
    format = "png",
    quality = 85,
    viewport = {},
    fullPage = false,
    waitUntil = "networkidle0",
    waitMs = 0,
    selector,
    headers = {},
    bindingName = "BROWSER",
  } = options

  const viewportWidth = viewport.width ?? 1280
  const viewportHeight = viewport.height ?? 800

  const binding = getBrowserBinding(bindingName)
  const puppeteer = binding ? await loadPuppeteer() : null

  // ----- dev-mode mock -----
  if (!binding || !puppeteer) {
    const mockBytes = base64ToUint8Array(MOCK_PNG_B64)
    const mimeMap: Record<ImageFormat, string> = {
      png: "image/png",
      jpeg: "image/jpeg",
      webp: "image/webp",
    }
    return {
      data: mockBytes,
      contentType: mimeMap[format],
      width: viewportWidth,
      height: viewportHeight,
      mock: true,
    }
  }

  // ----- real Cloudflare Browser Rendering -----
  const browser = await puppeteer.launch(binding)
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: viewportWidth, height: viewportHeight })

    if (Object.keys(headers).length) {
      await page.setExtraHTTPHeaders(headers)
    }

    const isHtml = /^\s*<!?[a-z]/i.test(urlOrHtml) || urlOrHtml.startsWith("<")
    if (isHtml) {
      await page.setContent(urlOrHtml, { waitUntil })
    } else {
      await page.goto(urlOrHtml, { waitUntil })
    }

    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs))
    }

    const screenshotOpts: Record<string, any> = { type: format, fullPage }
    if (format === "jpeg" || format === "webp") screenshotOpts.quality = quality

    let buffer: Buffer
    if (selector) {
      const el = await page.$(selector)
      if (!el) throw new Error(`[flare/browser] selector "${selector}" not found on page`)
      buffer = await el.screenshot(screenshotOpts)
    } else {
      buffer = await page.screenshot(screenshotOpts)
    }

    const mimeMap: Record<ImageFormat, string> = {
      png: "image/png",
      jpeg: "image/jpeg",
      webp: "image/webp",
    }

    return {
      data: new Uint8Array(buffer),
      contentType: mimeMap[format],
      width: viewportWidth,
      height: viewportHeight,
    }
  } finally {
    await browser.close()
  }
}

// ---------------------------------------------------------------------------
// generatePdf
// ---------------------------------------------------------------------------

/**
 * Generates a PDF of a URL or inline HTML string using Cloudflare Browser Rendering.
 *
 * Falls back to a minimal valid mock PDF in development when the BROWSER binding is unavailable.
 *
 * @example
 *   const { data } = await generatePdf("https://example.com/invoice/123")
 *   return new Response(data, {
 *     headers: {
 *       "Content-Type": "application/pdf",
 *       "Content-Disposition": 'attachment; filename="invoice.pdf"',
 *     },
 *   })
 */
export async function generatePdf(urlOrHtml: string, options: PdfOptions = {}): Promise<PdfResult> {
  if (!isHtmlTarget(urlOrHtml)) {
    assertSafeBrowserUrl(urlOrHtml)
  }
  const {
    format: paperFormat = "A4",
    orientation = "portrait",
    margin = {},
    printBackground = true,
    displayHeaderFooter = false,
    headerTemplate,
    footerTemplate,
    waitUntil = "networkidle0",
    waitMs = 0,
    bindingName = "BROWSER",
  } = options

  const binding = getBrowserBinding(bindingName)
  const puppeteer = binding ? await loadPuppeteer() : null

  // ----- dev-mode mock -----
  if (!binding || !puppeteer) {
    return {
      data: buildMockPdf(),
      contentType: "application/pdf",
      mock: true,
    }
  }

  // ----- real Cloudflare Browser Rendering -----
  const browser = await puppeteer.launch(binding)
  try {
    const page = await browser.newPage()

    const isHtml = /^\s*<!?[a-z]/i.test(urlOrHtml) || urlOrHtml.startsWith("<")
    if (isHtml) {
      await page.setContent(urlOrHtml, { waitUntil })
    } else {
      await page.goto(urlOrHtml, { waitUntil })
    }

    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs))
    }

    const pdfOpts: Record<string, any> = {
      format: paperFormat,
      landscape: orientation === "landscape",
      printBackground,
      displayHeaderFooter,
      margin: {
        top: margin.top ?? "1cm",
        right: margin.right ?? "1cm",
        bottom: margin.bottom ?? "1cm",
        left: margin.left ?? "1cm",
      },
    }
    if (headerTemplate) pdfOpts.headerTemplate = headerTemplate
    if (footerTemplate) pdfOpts.footerTemplate = footerTemplate

    const buffer: Buffer = await page.pdf(pdfOpts)

    return {
      data: new Uint8Array(buffer),
      contentType: "application/pdf",
    }
  } finally {
    await browser.close()
  }
}

// ---------------------------------------------------------------------------
// crawlPage
// ---------------------------------------------------------------------------

/**
 * Recursively crawls a website starting from `startUrl`, extracting text content and links from
 * each visited page.
 *
 * Falls back to a single mock page result in development when the BROWSER binding is unavailable.
 *
 * @example
 *   const { pages } = await crawlPage("https://docs.example.com", { maxPages: 20 })
 *   const corpus = pages.map((p) => p.text).join("\n\n")
 */
export async function crawlPage(
  startUrl: string,
  options: CrawlOptions = {},
): Promise<CrawlResult> {
  assertSafeBrowserUrl(startUrl)
  const start = Date.now()
  const {
    linkSelector = "a[href]",
    maxPages = 10,
    sameOrigin = true,
    waitUntil = "networkidle0",
    bindingName = "BROWSER",
  } = options

  const binding = getBrowserBinding(bindingName)
  const puppeteer = binding ? await loadPuppeteer() : null

  // ----- dev-mode mock -----
  if (!binding || !puppeteer) {
    return {
      pages: [
        {
          url: startUrl,
          title: "[Mock] Dev page",
          text: "[flare/browser] Mock crawl: BROWSER binding not available in development.",
          links: [],
          statusCode: 200,
        },
      ],
      durationMs: Date.now() - start,
    }
  }

  // ----- real Cloudflare Browser Rendering -----
  const browser = await puppeteer.launch(binding)
  const visited = new Set<string>()
  const queue: string[] = [startUrl]
  const pages: CrawledPage[] = []

  let origin: string
  try {
    origin = new URL(startUrl).origin
  } catch {
    origin = ""
  }

  try {
    while (queue.length > 0 && pages.length < maxPages) {
      const url = queue.shift()!
      if (visited.has(url)) continue
      visited.add(url)

      const crawled: CrawledPage = { url, title: "", text: "", links: [] }

      try {
        const page = await browser.newPage()
        const response = await page.goto(url, { waitUntil })
        crawled.statusCode = response?.status?.() ?? 200

        crawled.title = await page.title()
        crawled.text = await page.evaluate(() => document.body?.innerText ?? "")
        const rawLinks: string[] = await page.evaluate(
          (sel: string) =>
            Array.from(document.querySelectorAll(sel))
              .map((a: any) => a.href)
              .filter(Boolean),
          linkSelector,
        )

        crawled.links = rawLinks.filter((href) => {
          try {
            const u = new URL(href)
            return !sameOrigin || u.origin === origin
          } catch {
            return false
          }
        })

        for (const link of crawled.links) {
          if (!visited.has(link) && !queue.includes(link)) queue.push(link)
        }

        await page.close()
      } catch (err: any) {
        crawled.error = err?.message ?? String(err)
      }

      pages.push(crawled)
    }
  } finally {
    await browser.close()
  }

  return { pages, durationMs: Date.now() - start }
}

// ---------------------------------------------------------------------------
// renderOgSocialCard
// ---------------------------------------------------------------------------

/**
 * Generates an on-demand dynamic OpenGraph (OG) social card image (1200×630) on Cloudflare Edge
 * using headless browser rendering.
 *
 * @example
 *   ;```ts
 *   const { data, contentType } = await renderOgSocialCard({
 *     title: "Building Microservices on Cloudflare",
 *     description: "Fast RPC, Durable Objects, and Vectorize on the Edge",
 *     siteName: "NuxtFlare",
 *     theme: "dark",
 *   })
 *   return new Response(data, { headers: { "Content-Type": contentType } })
 *   ```
 */
export async function renderOgSocialCard(options: OgSocialCardOptions): Promise<ScreenshotResult> {
  const {
    title,
    description = "",
    siteName = "",
    themeColor = "#3b82f6",
    theme = "dark",
    logoUrl,
    author,
    viewport = { width: 1200, height: 630 },
    ...screenshotOpts
  } = options

  const bgStyle =
    theme === "light"
      ? "background: #ffffff; color: #0f172a;"
      : theme === "gradient"
        ? `background: linear-gradient(135deg, #090d16 0%, #1e1b4b 50%, #0f172a 100%); color: #f8fafc;`
        : "background: #090d16; color: #f8fafc;"

  const borderStyle =
    theme === "light" ? "border-color: #e2e8f0;" : "border-color: rgba(255,255,255,0.1);"
  const descColor = theme === "light" ? "color: #64748b;" : "color: #94a3b8;"

  const escapeHtml = (str: string) =>
    str.replace(
      /[&<>'"]/g,
      (tag) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[tag] || tag,
    )

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: ${viewport.width ?? 1200}px;
      height: ${viewport.height ?? 630}px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      ${bgStyle}
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 64px 72px;
      position: relative;
      overflow: hidden;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-weight: 600;
      font-size: 20px;
      color: ${themeColor};
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
    .logo {
      height: 36px;
      width: auto;
    }
    .content {
      display: flex;
      flex-direction: column;
      gap: 20px;
      max-width: 1040px;
    }
    .title {
      font-size: 56px;
      font-weight: 800;
      line-height: 1.15;
      letter-spacing: -0.02em;
    }
    .description {
      font-size: 24px;
      line-height: 1.45;
      ${descColor}
    }
    .footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-top: 1px solid;
      ${borderStyle}
      padding-top: 28px;
    }
    .author {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .author-img {
      width: 48px;
      height: 48px;
      border-radius: 50%;
      object-fit: cover;
    }
    .author-name {
      font-size: 20px;
      font-weight: 600;
    }
    .accent-bar {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 8px;
      background: ${themeColor};
    }
  </style>
</head>
<body>
  <div class="accent-bar"></div>
  <div class="badge">
    ${logoUrl ? `<img src="${escapeHtml(logoUrl)}" class="logo" />` : ""}
    <span>${escapeHtml(siteName || "NuxtFlare")}</span>
  </div>
  <div class="content">
    <h1 class="title">${escapeHtml(title)}</h1>
    ${description ? `<p class="description">${escapeHtml(description)}</p>` : ""}
  </div>
  <div class="footer">
    ${
      author
        ? `<div class="author">
            ${author.avatarUrl ? `<img src="${escapeHtml(author.avatarUrl)}" class="author-img" />` : ""}
            <div>
              <div class="author-name">${escapeHtml(author.name || "")}</div>
              ${author.handle ? `<div style="font-size: 16px; ${descColor}">${escapeHtml(author.handle)}</div>` : ""}
            </div>
          </div>`
        : `<div></div>`
    }
    <div style="font-size: 18px; font-weight: 500; ${descColor}">
      ${escapeHtml(siteName || "")}
    </div>
  </div>
</body>
</html>`

  return captureScreenshot(html, {
    ...screenshotOpts,
    viewport: { width: viewport.width ?? 1200, height: viewport.height ?? 630 },
  })
}

// ---------------------------------------------------------------------------
// generateInvoicePdf
// ---------------------------------------------------------------------------

/**
 * Generates a clean, professional PDF invoice on-demand on the edge using Cloudflare Browser
 * Rendering.
 *
 * @example
 *   ;```ts
 *   const { data } = await generateInvoicePdf({
 *     invoiceNumber: "INV-2026-0042",
 *     issueDate: "2026-11-11",
 *     seller: { name: "Acme Cloud Corp", email: "billing@acme.com" },
 *     customer: { name: "Client Studios", email: "finance@client.com" },
 *     items: [
 *       { description: "Edge Compute (Million Requests)", quantity: 50, unitPrice: 0.5 },
 *       { description: "Vectorize Storage (GB/mo)", quantity: 10, unitPrice: 5 },
 *     ],
 *     currency: "$",
 *     taxPercent: 10,
 *   })
 *   ```
 */
export async function generateInvoicePdf(options: GenerateInvoiceOptions): Promise<PdfResult> {
  const {
    invoiceNumber,
    issueDate,
    dueDate,
    seller,
    customer,
    items,
    currency = "$",
    taxPercent = 0,
    notes,
    ...pdfOpts
  } = options

  const escapeHtml = (str: string) =>
    str.replace(
      /[&<>'"]/g,
      (tag) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[tag] || tag,
    )

  const subtotal = items.reduce((acc, item) => acc + item.quantity * item.unitPrice, 0)
  const taxAmount = (subtotal * taxPercent) / 100
  const grandTotal = subtotal + taxAmount

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #1e293b;
      background: #ffffff;
      padding: 40px;
      font-size: 14px;
      line-height: 1.5;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 40px;
      padding-bottom: 24px;
      border-bottom: 2px solid #e2e8f0;
    }
    .company h2 {
      font-size: 24px;
      font-weight: 700;
      color: #0f172a;
      margin-bottom: 4px;
    }
    .company p { color: #64748b; font-size: 13px; }
    .invoice-meta {
      text-align: right;
    }
    .invoice-meta h1 {
      font-size: 28px;
      font-weight: 800;
      color: #0284c7;
      margin-bottom: 6px;
    }
    .meta-row {
      display: flex;
      justify-content: flex-end;
      gap: 12px;
      font-size: 13px;
      margin-bottom: 2px;
    }
    .meta-label { color: #64748b; }
    .meta-val { font-weight: 600; color: #0f172a; }
    .addresses {
      display: flex;
      justify-content: space-between;
      margin-bottom: 36px;
      gap: 24px;
    }
    .addr-box {
      flex: 1;
      padding: 16px;
      background: #f8fafc;
      border-radius: 8px;
      border: 1px solid #f1f5f9;
    }
    .addr-box h3 {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #64748b;
      margin-bottom: 8px;
    }
    .addr-name { font-weight: 700; font-size: 15px; color: #0f172a; margin-bottom: 4px; }
    .table-wrap { margin-bottom: 30px; }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th {
      background: #f1f5f9;
      color: #475569;
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 12px 14px;
      text-align: left;
    }
    th.right, td.right { text-align: right; }
    td {
      padding: 14px;
      border-bottom: 1px solid #e2e8f0;
      color: #334155;
    }
    .totals {
      display: flex;
      justify-content: flex-end;
      margin-bottom: 36px;
    }
    .totals-table {
      width: 280px;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      padding: 6px 0;
      font-size: 14px;
      color: #64748b;
    }
    .totals-row.grand-total {
      border-top: 2px solid #0f172a;
      margin-top: 8px;
      padding-top: 12px;
      font-size: 18px;
      font-weight: 800;
      color: #0f172a;
    }
    .notes {
      padding: 16px;
      background: #f8fafc;
      border-left: 4px solid #0284c7;
      border-radius: 0 8px 8px 0;
      color: #64748b;
      font-size: 13px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="company">
      <h2>${escapeHtml(seller.name)}</h2>
      ${seller.email ? `<p>${escapeHtml(seller.email)}</p>` : ""}
      ${seller.address ? `<p>${escapeHtml(seller.address)}</p>` : ""}
      ${seller.vatId ? `<p>VAT: ${escapeHtml(seller.vatId)}</p>` : ""}
    </div>
    <div class="invoice-meta">
      <h1>INVOICE</h1>
      <div class="meta-row"><span class="meta-label">Invoice #:</span><span class="meta-val">${escapeHtml(invoiceNumber)}</span></div>
      <div class="meta-row"><span class="meta-label">Date:</span><span class="meta-val">${escapeHtml(issueDate)}</span></div>
      ${dueDate ? `<div class="meta-row"><span class="meta-label">Due Date:</span><span class="meta-val">${escapeHtml(dueDate)}</span></div>` : ""}
    </div>
  </div>

  <div class="addresses">
    <div class="addr-box">
      <h3>Billed To</h3>
      <div class="addr-name">${escapeHtml(customer.name)}</div>
      ${customer.email ? `<p style="color: #64748b;">${escapeHtml(customer.email)}</p>` : ""}
      ${customer.address ? `<p style="color: #64748b;">${escapeHtml(customer.address)}</p>` : ""}
      ${customer.vatId ? `<p style="color: #64748b;">VAT: ${escapeHtml(customer.vatId)}</p>` : ""}
    </div>
  </div>

  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Description</th>
          <th class="right">Qty</th>
          <th class="right">Unit Price</th>
          <th class="right">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${items
          .map(
            (item) => `<tr>
              <td>${escapeHtml(item.description)}</td>
              <td class="right">${item.quantity}</td>
              <td class="right">${currency}${item.unitPrice.toFixed(2)}</td>
              <td class="right">${currency}${(item.quantity * item.unitPrice).toFixed(2)}</td>
            </tr>`,
          )
          .join("")}
      </tbody>
    </table>
  </div>

  <div class="totals">
    <div class="totals-table">
      <div class="totals-row"><span>Subtotal:</span><span>${currency}${subtotal.toFixed(2)}</span></div>
      ${
        taxPercent > 0
          ? `<div class="totals-row"><span>Tax (${taxPercent}%):</span><span>${currency}${taxAmount.toFixed(2)}</span></div>`
          : ""
      }
      <div class="totals-row grand-total"><span>Total:</span><span>${currency}${grandTotal.toFixed(2)}</span></div>
    </div>
  </div>

  ${notes ? `<div class="notes"><strong>Notes:</strong> ${escapeHtml(notes)}</div>` : ""}
</body>
</html>`

  return generatePdf(html, pdfOpts)
}
