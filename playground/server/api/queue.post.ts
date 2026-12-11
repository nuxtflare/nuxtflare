export default defineEventHandler(async (event) => {
  const body = await readBody(event)

  // Send message to the queue
  await queue.send({
    task: body?.task || "process-data",
    timestamp: Date.now(),
  })

  return { status: "queued" }
})
