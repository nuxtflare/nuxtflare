export default defineEventHandler(async () => {
  await purgeCache("demo-cached")
  return { purged: true }
})
