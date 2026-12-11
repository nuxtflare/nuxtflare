import { addServerImports, addServerPlugin, addTemplate } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, MailOptions } from "../types"
import { getJiti } from "../utils/local-db"
import { discoverMail, readMailTemplateContent } from "../utils/mail"

export async function setupMail(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  // 23. Transactional Mail & Dev Mailbox Layer (Tier 2 Solution)
  // ══════════════════════════════════════════════════════════════════════════
  const layers = (nuxt.options as any)._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  const discovered = discoverMail(layers)

  // Auto-enable mail if flare/mail/index.ts or flare/mail/templates/ exists (unless opted out)
  if (
    options.mail !== false &&
    !options.mail &&
    (discovered.configFile || discovered.templates.length > 0)
  ) {
    options.mail = true
  }

  if (options.mail) {
    let fileConfig: MailOptions = {}
    if (discovered.configFile) {
      try {
        const jiti = await getJiti(nuxt.options.rootDir)
        const loaded = await jiti.import(discovered.configFile)
        if (loaded && typeof loaded === "object") {
          fileConfig = loaded as MailOptions
        }
      } catch (err: any) {
        logger.warn(`[flare] mail: failed to load ${discovered.configFile}: ${err?.message || err}`)
      }
      logger.info(`[flare] mail: discovered flare/mail/index.ts`)
    }

    const optConfig = (typeof options.mail === "object" ? options.mail : {}) as MailOptions
    const mailConfig: MailOptions = {
      ...fileConfig,
      ...optConfig,
      branding: { ...fileConfig.branding, ...optConfig.branding },
      presets: { ...fileConfig.presets, ...optConfig.presets },
      tracking: { ...fileConfig.tracking, ...optConfig.tracking },
    }

    const rc = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<
      string,
      any
    >
    rc.flare = rc.flare || {}
    rc.flare.mail = {
      enabled: true,
      provider: mailConfig.provider || "cloudflare",
      from: mailConfig.from || "",
      devMailbox: mailConfig.devMailbox !== false,
      branding: mailConfig.branding || {},
      presets: mailConfig.presets || {},
      queue: mailConfig.queue || false,
      tracking: mailConfig.tracking || {},
    }

    // Bundle and register file-based email templates from flare/mail/templates/
    if (discovered.templates.length > 0) {
      const emailTemplatesUtil = resolver
        .resolve("./runtime/server/utils/email-templates")
        .replace(/\\/g, "/")

      const pluginTemplate = addTemplate({
        filename: "flare/mail-templates.mjs",
        write: true,
        getContents: () => {
          const imports: string[] = []
          const registrations: string[] = []

          discovered.templates.forEach((tmpl, idx) => {
            if (tmpl.ext === "ts" || tmpl.ext === "js") {
              const importPath = tmpl.filePath.replace(/\\/g, "/")
              imports.push(`import tmpl_${idx} from "${importPath}"`)
              registrations.push(
                `  if (typeof tmpl_${idx} === "function") defineEmailTemplate(${JSON.stringify(tmpl.name)}, tmpl_${idx})`,
              )
            } else if (tmpl.ext === "md") {
              const content = readMailTemplateContent(tmpl.filePath)
              registrations.push(
                `  registerMarkdownTemplate(${JSON.stringify(tmpl.name)}, ${JSON.stringify(content)})`,
              )
            } else if (tmpl.ext === "html") {
              const content = readMailTemplateContent(tmpl.filePath)
              registrations.push(
                `  registerHtmlTemplate(${JSON.stringify(tmpl.name)}, ${JSON.stringify(content)})`,
              )
            }
          })

          return [
            `import { defineEmailTemplate, registerMarkdownTemplate, registerHtmlTemplate } from "${emailTemplatesUtil}"`,
            ...imports,
            "",
            "export default () => {",
            ...registrations,
            "}",
            "",
          ].join("\n")
        },
      })

      addServerPlugin(pluginTemplate.dst)
      logger.info(
        `[flare] mail: registered ${discovered.templates.length} template(s) from flare/mail/templates/`,
      )
    }

    // Server auto-imports
    addServerImports([
      {
        name: "defineMail",
        from: resolver.resolve("./runtime/server/utils/email-templates"),
      },
      { name: "sendMail", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "useMail", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "getDevMailbox", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "clearDevMailbox", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "recordEmailOpen", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "recordEmailClick", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "recordEmailBounce", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "suppressEmail", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "isEmailSuppressed", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "unsuppressEmail", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "listSuppressedEmails", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "recordSoftBounce", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "generateUnsubscribeToken", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "verifyUnsubscribeToken", from: resolver.resolve("./runtime/server/utils/mail") },
      {
        name: "buildListUnsubscribeHeaders",
        from: resolver.resolve("./runtime/server/utils/mail"),
      },
      { name: "injectEmailTracking", from: resolver.resolve("./runtime/server/utils/mail") },
      { name: "deliverMailDirect", from: resolver.resolve("./runtime/server/utils/mail") },
      {
        name: "renderEmailTemplate",
        from: resolver.resolve("./runtime/server/utils/email-templates"),
      },
      {
        name: "defineEmailTemplate",
        from: resolver.resolve("./runtime/server/utils/email-templates"),
      },
      {
        name: "renderMarkdownEmail",
        from: resolver.resolve("./runtime/server/utils/email-templates"),
      },
      {
        name: "renderEmailButton",
        from: resolver.resolve("./runtime/server/utils/email-templates"),
      },
      {
        name: "renderEmailLayout",
        from: resolver.resolve("./runtime/server/utils/email-templates"),
      },
    ])
  }
}
