import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test"

import {
  defineEmailTemplate,
  defineMail,
  registerHtmlTemplate,
  registerMarkdownTemplate,
} from "../src/runtime/server/utils/email-templates"
import { clearDevMailbox, getDevMailbox, sendMail } from "../src/runtime/server/utils/mail"
import { discoverMail } from "../src/utils/mail"

describe("File-Based Mail (flare/mail/)", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "flare-mail-test-"))
    clearDevMailbox()
    ;(globalThis as any).__NUXT_RUNTIME_CONFIG__ = {
      flare: {
        mail: defineMail({
          from: "Acme <noreply@acme.com>",
          provider: "dev",
          devMailbox: true,
          branding: {
            companyName: "Acme",
            brandColor: "#10b981",
          },
          presets: {
            billing: {
              from: "Acme Billing <billing@acme.com>",
              replyTo: "billing-help@acme.com",
              branding: { companyName: "Acme Billing", brandColor: "#6366f1" },
            },
          },
        }),
      },
    }
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
    delete (globalThis as any).__NUXT_RUNTIME_CONFIG__
  })

  it("discovers flare/mail/index.ts and nested templates", () => {
    mkdirSync(join(tmpDir, "flare/mail/templates/auth"), { recursive: true })
    writeFileSync(join(tmpDir, "flare/mail/index.ts"), "export default defineMail({})")
    writeFileSync(join(tmpDir, "flare/mail/templates/welcome.md"), "---\nsubject: Hi\n---\nHello")
    writeFileSync(
      join(tmpDir, "flare/mail/templates/auth/reset.html"),
      "---\nsubject: Reset\n---\n<p>Reset</p>",
    )
    writeFileSync(
      join(tmpDir, "flare/mail/templates/invoice.ts"),
      "export default defineEmailTemplate(() => ({ html: '<p>Invoice</p>' }))",
    )

    const result = discoverMail([{ cwd: tmpDir }])
    expect(result.configFile).toContain("index.ts")
    expect(result.templates.map((t) => `${t.name}:${t.ext}`).sort()).toEqual([
      "auth/reset:html",
      "invoice:ts",
      "welcome:md",
    ])
  })

  it("renders .md template with frontmatter, interpolation, and preset", async () => {
    registerMarkdownTemplate(
      "test-invoice-md",
      [
        "---",
        "subject: Invoice #{{id}}",
        "preset: billing",
        "---",
        "",
        "Hi {{user.name}}, your total is {{amount}}.",
      ].join("\n"),
    )

    await sendMail({
      to: "alice@example.com",
      template: "test-invoice-md",
      data: { id: "INV-42", amount: "$99", user: { name: "Alice" } },
    })

    const sent = getDevMailbox()[0]!
    expect(sent.from).toBe("Acme Billing <billing@acme.com>")
    expect(sent.subject).toBe("Invoice #INV-42")
    expect(sent.html).toContain("Hi Alice, your total is $99.")
    expect(sent.html).toContain("Acme Billing")
  })

  it("renders .html template with escaped variables and dynamic branding override", async () => {
    registerHtmlTemplate(
      "test-welcome-html",
      ["---", "subject: Welcome {{name}}", "---", "<h1>Hello {{name}}</h1>"].join("\n"),
    )

    await sendMail({
      to: "bob@example.com",
      from: "Tenant <hello@tenant.io>",
      branding: { companyName: "TenantCo", brandColor: "#ec4899" },
      template: "test-welcome-html",
      data: { name: "<Bob>" },
    })

    const sent = getDevMailbox()[0]!
    expect(sent.from).toBe("Tenant <hello@tenant.io>")
    expect(sent.subject).toBe("Welcome <Bob>")
    expect(sent.html).toContain("<h1>Hello &lt;Bob&gt;</h1>")
  })

  it("supports 1-arg defineEmailTemplate for file-based TS templates", async () => {
    const handler = defineEmailTemplate<{ code: string }>((data, branding) => ({
      subject: `Code for ${branding?.companyName}: ${data.code}`,
      html: `<p>${data.code}</p>`,
    }))
    defineEmailTemplate("test-ts-tmpl", handler)

    await sendMail({
      to: "carol@example.com",
      preset: "billing",
      template: "test-ts-tmpl",
      data: { code: "123456" },
    })

    const sent = getDevMailbox()[0]!
    expect(sent.from).toBe("Acme Billing <billing@acme.com>")
    expect(sent.subject).toBe("Code for Acme Billing: 123456")
  })
})
