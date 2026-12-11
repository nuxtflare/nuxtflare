/**
 * Cloudflare Browser Rendering binding representation. Represents the Worker Fetcher used to
 * communicate with the headless Chromium instance.
 */
export interface BrowserBinding {
  /** Fetcher to communicate directly with the Cloudflare Browser Rendering session */
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
  [key: string]: unknown
}

export interface NuxtFlareBrowser {
  /** Access the raw underlying Cloudflare Browser Rendering binding fetcher. */
  raw(bindingName?: string): BrowserBinding

  /** The underlying browser binding fetcher. */
  readonly binding: BrowserBinding

  /**
   * Launch a headless Chromium browser instance using `@cloudflare/puppeteer`. Requires
   * `@cloudflare/puppeteer` to be installed.
   *
   * @param options Optional launch options passed to `puppeteer.launch(binding, options)`
   */
  launch(options?: Record<string, unknown>): Promise<unknown>

  /**
   * Connect to an existing browser session using `@cloudflare/puppeteer`. Requires
   * `@cloudflare/puppeteer` to be installed.
   *
   * @param sessionId The browser session ID
   */
  connect(sessionId: string): Promise<unknown>
}
