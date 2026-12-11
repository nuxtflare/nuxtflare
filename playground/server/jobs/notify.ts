/**
 * Zero-config background job demo: server/jobs/notify.ts
 *
 * This file is auto-discovered by flare (server/jobs/ convention). Its presence automatically
 * activates background jobs and Cloudflare Queue support.
 *
 * You can dispatch this job from anywhere in your server code using: await dispatchJob("notify", {
 * userId: "user_123", message: "Hello from background job!" })
 */

export interface NotifyPayload {
  userId: string
  message: string
  channel?: "email" | "push" | "sms"
}

export default defineJob<NotifyPayload>("notify", async (data, ctx) => {
  console.log(`[Job:notify] Processing notification for user ${data.userId}:`, {
    jobId: ctx.id,
    attempt: ctx.attempts,
    message: data.message,
    channel: data.channel ?? "push",
  })

  // Perform background async task (e.g., send push notification, webhook, etc.)
  // If an error is thrown, the job will be retried according to maxRetries.
})
