import { addTemplate, addNitroPlugin, addImports, addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { resolveBindingName } from "../utils/bindings"
import { findEmailHandlerFiles } from "../utils/email-inbound"

export async function setupEmail(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (options.email) {
    process.env.FLARE_DEFAULT_EMAIL_BINDING = resolveBindingName(
      "email",
      typeof options.email === "object" ? options.email.binding : undefined,
      "EMAIL",
    )
    let senderIdentities: Array<{ key: string; address: string; name?: string; label: string }> = []
    if (typeof options.email === "object" && options.email.from) {
      const parseSender = (key: string, raw: string) => {
        const trimmed = raw.trim()
        const match = trimmed.match(/^(?:(?:"?([^"]*)"?\s)?<([^>]+)>|([^<>\s]+))$/)
        if (match) {
          const name = match[1]?.trim()
          const address = (match[2] || match[3] || trimmed).trim()
          return { key, address, name: name || undefined, label: trimmed }
        }
        return { key, address: trimmed, label: trimmed }
      }

      if (typeof options.email.from === "string") {
        process.env.FLARE_EMAIL_FROM = options.email.from
        senderIdentities = [parseSender("default", options.email.from)]
      } else if (typeof options.email.from === "object") {
        process.env.FLARE_EMAIL_SENDERS = JSON.stringify(options.email.from)
        process.env.FLARE_EMAIL_FROM =
          options.email.from.default || Object.values(options.email.from)[0] || ""
        senderIdentities = Object.entries(options.email.from).map(([key, val]) =>
          parseSender(key, val as string),
        )
      }
    }

    const publicConfig = ((nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}).public =
      nuxt.options.runtimeConfig.public || {}) as Record<string, any>
    publicConfig.flare = publicConfig.flare || {}
    publicConfig.flare.email = {
      senders: senderIdentities,
    }
  }

  // ── Inbound Email Handler Template ───────────────────────────────────────
  const getEmailHandlerFiles = () =>
    findEmailHandlerFiles(
      nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }],
      typeof options.email === "object" && typeof options.email.inbound === "object"
        ? options.email.inbound.dir
        : undefined,
    )

  const hasInboundEmail =
    (typeof options.email === "object" && options.email.inbound) ||
    getEmailHandlerFiles().length > 0

  const emailInboundTemplate = addTemplate({
    filename: "flare/email-inbound-handler.ts",
    write: true,
    getContents: () => {
      const emailFiles = getEmailHandlerFiles()
      if (emailFiles.length === 0) {
        return "const inboundHandler = null;\nexport default inboundHandler;\n"
      }
      if (emailFiles.length === 1) {
        const importPath = emailFiles[0]!.replace(/\\/g, "/").replace(/\.ts$/, "")
        return `import emailHandler from "${importPath}";\nexport default async function (ctx: any) {\n  const handler = (emailHandler as any)?.default || emailHandler;\n  if (typeof handler === "function") {\n    await handler(ctx);\n  }\n};\n`
      }
      const emailImports = emailFiles
        .map(
          (file, idx) =>
            `import * as h_${idx} from "${file.replace(/\\/g, "/").replace(/\.ts$/, "")}";`,
        )
        .join("\n")
      const callEntries = emailFiles
        .map((_, idx) => `  await ((h_${idx} as any).default || h_${idx})(ctx);`)
        .join("\n")
      return `${emailImports}\n\nexport default async function (ctx: any) {\n${callEntries}\n};\n`
    },
  })

  nuxt.options.alias["#flare/email-inbound-handler"] = emailInboundTemplate.dst

  if (hasInboundEmail || options.email) {
    addNitroPlugin(resolver.resolve("./runtime/server/plugins/email-inbound"))
  }

  // 16. Cloudflare Send Email Auto-Imports
  if (options.email) {
    const emailRuntime = resolver.resolve("./runtime/email")
    addImports([
      {
        name: "useEmailSenders",
        from: emailRuntime,
      },
    ])

    addServerImports([
      {
        name: "email",
        from: emailRuntime,
      },
      {
        name: "sendEmail",
        from: emailRuntime,
      },
      {
        name: "useEmail",
        from: emailRuntime,
      },
      {
        name: "useEmailSenders",
        from: emailRuntime,
      },
      {
        name: "getEmailBinding",
        from: emailRuntime,
      },
    ])
  }
}
