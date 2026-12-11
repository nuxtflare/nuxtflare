import { sendEmail } from "../../email"
import type {
  InboundEmailContext,
  InboundEmailHandler,
  InboundEmailMessage,
  SendEmailOptions,
  SendEmailResult,
} from "../../types/email"

/**
 * Defines an inbound email handler for Cloudflare Email Workers.
 *
 * @example
 *   ;```ts [server/email/incoming.ts]
 *   export default defineEmailHandler(async ({ message, forward, reply }) => {
 *   console.log("From:", message.from)
 *   console.log("Subject:", message.headers.get("subject"))
 *   const text = await message.text()
 *
 *   if (message.from.endsWith("@spam.com")) {
 *   message.setReject("Spam not accepted")
 *   return
 *   }
 *
 *   await reply({
 *   subject: "Received your message",
 *   text: "Thank you for contacting us!",
 *   })
 *   })
 *   ```
 */
export function defineEmailHandler(handler: InboundEmailHandler): InboundEmailHandler {
  return handler
}

/**
 * Wraps raw Cloudflare `ForwardableEmailMessage` (or a mock/simulated message) into a typed,
 * convenient InboundEmailContext.
 */
export function createInboundEmailContext(
  rawMessage: any,
  env?: any,
  ctx?: any,
): InboundEmailContext {
  const from = rawMessage.from || ""
  const to = rawMessage.to || ""
  const headers: Headers =
    rawMessage.headers instanceof Headers
      ? rawMessage.headers
      : new Headers(rawMessage.headers || {})

  let cachedText: string | null = null

  const readStreamAsText = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let result = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      result += decoder.decode(value, { stream: true })
    }
    result += decoder.decode()
    return result
  }

  const message: InboundEmailMessage = {
    from,
    to,
    headers,
    raw: rawMessage.raw,
    rawSize: rawMessage.rawSize ?? 0,

    setReject(reason: string) {
      if (typeof rawMessage.setReject === "function") {
        rawMessage.setReject(reason)
      } else {
        console.warn(`[flare:email:inbound] Email rejected: ${reason}`)
      }
    },

    async forward(rcptTo: string, extraHeaders?: Headers) {
      if (typeof rawMessage.forward === "function") {
        await rawMessage.forward(rcptTo, extraHeaders)
      } else {
        console.log(`[flare:email:inbound] Forwarding email to ${rcptTo}`)
      }
    },

    async reply(options: SendEmailOptions): Promise<SendEmailResult> {
      const origSubject = headers.get("subject")
      let subject = options.subject
      if (!subject) {
        if (origSubject) {
          subject = /^re:\s*/i.test(origSubject) ? origSubject : `Re: ${origSubject}`
        } else {
          subject = "Re: Your message"
        }
      }
      return sendEmail({
        ...options,
        to: options.to || from,
        subject,
      })
    },

    async text(): Promise<string> {
      if (cachedText !== null) return cachedText
      if (typeof rawMessage.text === "string") {
        cachedText = rawMessage.text
        return rawMessage.text
      }
      if (rawMessage.raw && typeof rawMessage.raw.getReader === "function") {
        const text = await readStreamAsText(rawMessage.raw)
        cachedText = text
        return text
      }
      return ""
    },

    async json<T = any>(): Promise<T> {
      const content = await this.text()
      return JSON.parse(content) as T
    },
  }

  return {
    message,
    forward: (rcptTo, extraHeaders) => message.forward(rcptTo, extraHeaders),
    reply: (options) => message.reply(options),
    reject: (reason) => message.setReject(reason),
    env,
    context: ctx,
  }
}
