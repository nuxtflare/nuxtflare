/**
 * Cloudflare Worker-to-Worker Service Binding types. Supports standard Worker Fetcher interface
 * (HTTP-style invocation) and Cloudflare Workers RPC direct interface methods.
 */

export interface FetcherOptions {
  headers?: Record<string, string>
  cf?: Record<string, unknown>
  redirect?: RequestRedirect
}

/** Cloudflare Worker Service Fetcher binding interface. */
export interface ServiceBindingFetcher {
  fetch(input: RequestInfo | URL | string, init?: RequestInit): Promise<Response>
  connect?(address: unknown, options?: unknown): unknown
  [key: string]: unknown
}

/** Service binding request options for HTTP-style calls. */
export interface ServiceRequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS"
  headers?: Record<string, string>
  body?: unknown
  query?: Record<string, unknown>
}

/** Typed client for interacting with another Cloudflare Worker service. */
export interface NuxtFlareServiceClient<TRpc = Record<string, unknown>> {
  /** The raw Cloudflare Worker Fetcher binding instance */
  readonly raw: ServiceBindingFetcher

  /**
   * Directly invokes `fetch()` on the service binding.
   *
   * @param path The URL path (e.g. "/api/v1/users")
   * @param init Optional Fetch RequestInit options
   */
  fetch(path: string, init?: RequestInit): Promise<Response>

  /**
   * Convenient typed JSON request helper.
   *
   * @param path The URL path or endpoint
   * @param options Request options including method, query, body, headers
   * @returns Parsed JSON body typed as T
   */
  request<T = unknown>(path: string, options?: ServiceRequestOptions): Promise<T>

  /** Shortcut for GET request returning JSON */
  get<T = unknown>(
    path: string,
    query?: Record<string, unknown>,
    headers?: Record<string, string>,
  ): Promise<T>

  /** Shortcut for POST request with JSON payload returning JSON */
  post<T = unknown>(
    path: string,
    body?: unknown,
    options?: Omit<ServiceRequestOptions, "method" | "body">,
  ): Promise<T>

  /** Shortcut for PUT request with JSON payload returning JSON */
  put<T = unknown>(
    path: string,
    body?: unknown,
    options?: Omit<ServiceRequestOptions, "method" | "body">,
  ): Promise<T>

  /** Shortcut for PATCH request with JSON payload returning JSON */
  patch<T = unknown>(
    path: string,
    body?: unknown,
    options?: Omit<ServiceRequestOptions, "method" | "body">,
  ): Promise<T>

  /** Shortcut for DELETE request returning JSON */
  delete<T = unknown>(
    path: string,
    query?: Record<string, unknown>,
    headers?: Record<string, string>,
  ): Promise<T>

  /**
   * Direct RPC proxy for Cloudflare Workers RPC. Calls exported RPC methods directly across workers
   * without HTTP serialization.
   *
   * @example
   *   ;```ts
   *   const billing = useServiceBinding<BillingService>("BILLING")
   *   const invoice = await billing.rpc.getInvoice("inv_123")
   *   ```
   */
  readonly rpc: TRpc
}
