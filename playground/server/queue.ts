export default defineQueueHandler(async (batch) => {
  for (const message of batch.messages) {
    console.log(`[Queue] Processing message ${message.id}:`, message.body)
    message.ack()
  }
})
