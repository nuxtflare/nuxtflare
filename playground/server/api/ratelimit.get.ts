export default defineEventHandler(async (event) => {
  const ip = getHeader(event, "cf-connecting-ip") || "127.0.0.1"

  // Evaluate rate limit for client IP
  const { success } = await rateLimit.limit({ key: ip })

  if (!success) {
    throw createError({
      statusCode: 429,
      statusMessage: "Too Many Requests",
    })
  }

  return { allowed: true }
})
