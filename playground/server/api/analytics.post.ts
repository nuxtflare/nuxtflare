export default defineEventHandler(async (event) => {
  const body = await readBody(event)

  // Fire-and-forget data point write to Analytics Engine
  analytics.writeDataPoint({
    indexes: [body?.userId || "anonymous"],
    blobs: [body?.event || "page_view", "Chrome", "US"],
    doubles: [body?.duration || 120, 1],
  })

  return { recorded: true }
})
