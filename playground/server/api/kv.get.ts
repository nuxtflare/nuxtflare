import { defineEventHandler, getQuery } from "nuxt/server"

export default defineEventHandler(async (event) => {
  const query = getQuery(event)

  // 1. List all keys if requested
  if (query.keys === "true" || query.all === "true") {
    const allKeys = await kv.keys()
    return {
      success: true,
      keys: allKeys,
      count: allKeys.length,
    }
  }

  // 2. Fetch specific key if requested
  if (typeof query.key === "string" && query.key) {
    const value = await kv.get(query.key)
    const exists = await kv.has(query.key)
    return {
      success: true,
      key: query.key,
      value,
      exists,
    }
  }

  // 3. Default: increment page visits counter
  const currentVisits = (await kv.get<number>("page_visits")) || 0
  const nextVisits = currentVisits + 1
  await kv.set("page_visits", nextVisits)

  return {
    success: true,
    page_visits: nextVisits,
    timestamp: new Date().toISOString(),
  }
})
