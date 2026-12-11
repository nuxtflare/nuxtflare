export default defineEventHandler(async (event) => {
  const body = await readBody(event)

  // Demo: Query nearest neighbors using auto-imported `vectorize`
  const results = await vectorize.query(body?.vector || [0.1, 0.2, 0.3], {
    topK: 5,
    returnMetadata: "all",
  })

  return results
})
