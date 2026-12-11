import { analyticsEvents } from "#db/d1-analytics/schema"

export default defineEventHandler(async (event) => {
  const { name, userId, properties } = await readBody<{
    name: string
    userId?: string
    properties?: Record<string, unknown>
  }>(event)

  if (!name) throw createError({ statusCode: 400, message: "event name required" })

  const analyticsDb = db("d1Analytics", { event })

  const id = crypto.randomUUID()
  await analyticsDb
    .insert(analyticsEvents)
    .values({ id, event: name, userId, properties, timestamp: Date.now() })

  return { ok: true, id }
})
