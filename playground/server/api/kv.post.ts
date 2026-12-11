import { defineEventHandler, createError, readBody } from "nuxt/server"

export default defineEventHandler(async (event) => {
  const body = await readBody(event)

  if (!body || typeof body.key !== "string") {
    throw createError({
      statusCode: 400,
      statusMessage: "Field 'key' (string) is required in JSON body.",
    })
  }

  const options = body.ttl ? { ttl: Number(body.ttl) } : undefined
  await kv.set(body.key, body.value, options)

  const retrieved = await kv.get(body.key)

  return {
    success: true,
    message: `Stored key "${body.key}" in Cloudflare KV successfully`,
    key: body.key,
    value: retrieved,
  }
})
