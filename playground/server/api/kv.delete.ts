import { defineEventHandler, createError, getQuery, readBody } from "nuxt/server"

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const body = event.req.method === "DELETE" ? await readBody(event).catch(() => ({})) : {}
  const targetKey = (query.key as string) || (body?.key as string)

  if (!targetKey) {
    throw createError({
      statusCode: 400,
      statusMessage: "Query parameter '?key=...' or JSON body '{ key }' is required.",
    })
  }

  const existedBefore = await kv.has(targetKey)
  await kv.delete(targetKey)
  const stillExists = await kv.has(targetKey)

  return {
    success: true,
    deleted: targetKey,
    existedBefore,
    stillExists,
  }
})
