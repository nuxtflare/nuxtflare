import { addDevLog } from "../utils/dev-logs"

export default function (nitroApp: any) {
  nitroApp.hooks?.hook("request", (event: any) => {
    event._flareStartTime = Date.now()
  })

  nitroApp.hooks?.hook("response", (response: any, { event }: any = {}) => {
    const ev = event || response
    const url: string = ev?.node?.req?.url || ev?.path || ""

    // Filter out asset requests to reduce noise
    if (url.startsWith("/_nuxt") || url.startsWith("/__nuxt") || url.startsWith("/favicon.ico")) {
      return
    }

    const duration = ev?._flareStartTime ? Date.now() - ev._flareStartTime : 0
    const status = response?.status || ev?.node?.res?.statusCode || 200
    const method = ev?.node?.req?.method || ev?.method || "GET"

    let level: "info" | "warn" | "error" = "info"
    if (status >= 500) {
      level = "error"
    } else if (status >= 400) {
      level = "warn"
    }

    let source = "nitro:http"
    if (url.startsWith("/api/auth") || url.startsWith("/auth")) {
      source = "flare:auth"
    } else if (url.startsWith("/api/tenants")) {
      source = "flare:tenant"
    } else if (url.startsWith("/api/agents")) {
      source = "flare:agent"
    } else if (url.startsWith("/api/analytics")) {
      source = "flare:analytics"
    }

    addDevLog({
      level,
      source,
      message: `${method} ${url} - ${status} (${duration}ms)`,
      durationMs: duration,
      status,
    })
  })

  nitroApp.hooks?.hook("error", (error: any, { event }: any) => {
    const url = event?.node?.req?.url || ""
    addDevLog({
      level: "error",
      source: "nitro:error",
      message: `${error?.message || "Internal error"} on ${url}`,
      status: error?.statusCode || 500,
    })
  })
}
