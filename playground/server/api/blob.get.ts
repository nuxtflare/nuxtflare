export default defineEventHandler(async () => {
  // Direct auto-imported `blob` from @cflayer/core via @cflayer/nuxt
  const content = `Hello from CFLayer Blob! Timestamp: ${new Date().toISOString()}`
  await blob.put("hello.txt", content)

  const retrieved = await blob.text("hello.txt")
  const exists = await blob.has("hello.txt")

  return {
    success: true,
    exists,
    retrieved,
  }
})
