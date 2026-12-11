import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type { CFEvent } from "./types/index"
import type {
  ServiceBindingFetcher,
  NuxtFlareServiceClient,
  ServiceRequestOptions,
} from "./types/service"

export type * from "./types/service"

/**
 * Returns the raw Cloudflare Worker Service Fetcher binding from the environment.
 *
 * @param serviceName Cloudflare service binding name or alias
 * @param event Optional event context
 */
export function getServiceBinding(serviceName: string, event?: CFEvent): ServiceBindingFetcher {
  const resolvedBinding = resolveRuntimeBinding("service", serviceName, serviceName)
  const env = getCloudflareEnv(event)
  const binding = env[resolvedBinding] || env[serviceName]

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare Service Binding "${resolvedBinding}" (or "${serviceName}") was not found. ` +
        `Check your wrangler.json services configuration or environment variables.`,
    )
  }

  return binding as ServiceBindingFetcher
}

/**
 * Creates a typed Service Binding client for calling another Cloudflare Worker. Supports both
 * HTTP-style fetch/JSON requests and Cloudflare Workers RPC direct method calls.
 *
 * @example
 *   ;```ts
 *   interface AuthService {
 *     verifyToken(token: string): Promise<{ userId: string }>
 *   }
 *
 *   const auth = useServiceBinding<AuthService>("AUTH_SERVICE")
 *
 *   // RPC style (zero HTTP serialization overhead)
 *   const user = await auth.rpc.verifyToken("jwt-xyz")
 *
 *   // HTTP style
 *   const profile = await auth.get("/api/profile", { userId: user.userId })
 *   ```
 */
export function createServiceClient<TRpc = Record<string, any>>(
  serviceName: string,
  event?: CFEvent,
): NuxtFlareServiceClient<TRpc> {
  const getRaw = () => getServiceBinding(serviceName, event)

  const buildUrl = (path: string, query?: Record<string, any>) => {
    let cleanPath =
      path.startsWith("http://") || path.startsWith("https://")
        ? path
        : `https://service${path.startsWith("/") ? "" : "/"}${path}`

    if (query && Object.keys(query).length > 0) {
      const url = new URL(cleanPath)
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) {
          url.searchParams.set(k, String(v))
        }
      }
      cleanPath = url.toString()
    }
    return cleanPath
  }

  const request = async <T = any>(
    path: string,
    options: ServiceRequestOptions = {},
  ): Promise<T> => {
    const { method = "GET", query, body, headers = {} } = options
    const url = buildUrl(path, query)

    const reqHeaders: Record<string, string> = {
      Accept: "application/json",
      ...headers,
    }

    let reqBody: any = undefined
    if (body !== undefined && body !== null) {
      if (typeof body === "string" || body instanceof Uint8Array || body instanceof Blob) {
        reqBody = body
      } else {
        reqBody = JSON.stringify(body)
        if (!reqHeaders["Content-Type"]) {
          reqHeaders["Content-Type"] = "application/json"
        }
      }
    }

    const raw = getRaw()
    const response = await raw.fetch(url, {
      method,
      headers: reqHeaders,
      body: reqBody,
    })

    if (!response.ok) {
      let errorMsg = `Service call to "${serviceName}" failed with status ${response.status}`
      try {
        const errorJson = await response.json()
        if (errorJson && (errorJson.message || errorJson.error)) {
          errorMsg = errorJson.message || errorJson.error
        }
      } catch {
        // Fall back to status text
        if (response.statusText) {
          errorMsg += `: ${response.statusText}`
        }
      }
      const err = new Error(errorMsg) as any
      err.status = response.status
      err.response = response
      throw err
    }

    const contentType = response.headers.get("content-type") || ""
    if (contentType.includes("application/json")) {
      return (await response.json()) as T
    }
    return (await response.text()) as unknown as T
  }

  // Cloudflare Workers RPC Proxy: any property call on `rpc.methodName(...)`
  // invokes the underlying binding method directly if present, or sends an RPC dispatch
  const rpcProxy = new Proxy({} as any, {
    get(_target, prop: string) {
      if (typeof prop !== "string") return undefined
      return async (...args: any[]) => {
        const raw = getRaw()
        // If the binding exposes direct RPC methods (Cloudflare Workers RPC)
        if (typeof (raw as any)[prop] === "function") {
          return (raw as any)[prop](...args)
        }

        // Fallback: If not directly exposed on fetcher, dispatch via internal /__rpc endpoint
        const res = await raw.fetch(`https://service/__rpc/${prop}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ args }),
        })

        if (!res.ok) {
          throw new Error(
            `RPC call "${prop}" to service "${serviceName}" failed with status ${res.status}`,
          )
        }

        const data: any = await res.json()
        return data?.result !== undefined ? data.result : data
      }
    },
  })

  return {
    get raw() {
      return getRaw()
    },
    fetch(path: string, init?: RequestInit) {
      const url = buildUrl(path)
      return getRaw().fetch(url, init)
    },
    request,
    get<T = any>(path: string, query?: Record<string, any>, headers?: Record<string, string>) {
      return request<T>(path, { method: "GET", query, headers })
    },
    post<T = any>(
      path: string,
      body?: any,
      options: Omit<ServiceRequestOptions, "method" | "body"> = {},
    ) {
      return request<T>(path, { method: "POST", body, ...options })
    },
    put<T = any>(
      path: string,
      body?: any,
      options: Omit<ServiceRequestOptions, "method" | "body"> = {},
    ) {
      return request<T>(path, { method: "PUT", body, ...options })
    },
    patch<T = any>(
      path: string,
      body?: any,
      options: Omit<ServiceRequestOptions, "method" | "body"> = {},
    ) {
      return request<T>(path, { method: "PATCH", body, ...options })
    },
    delete<T = any>(path: string, query?: Record<string, any>, headers?: Record<string, string>) {
      return request<T>(path, { method: "DELETE", query, headers })
    },
    get rpc(): TRpc {
      return rpcProxy as TRpc
    },
  }
}

/**
 * Access a typed Worker-to-Worker Service Binding client.
 *
 * @param serviceName Service binding name or alias configured in wrangler.json
 * @param event Optional event context
 */
export const useServiceBinding = createServiceClient
