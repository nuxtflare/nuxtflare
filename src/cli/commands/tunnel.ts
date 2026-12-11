import { spawn } from "node:child_process"

import { defineCommand } from "citty"
import { resolve } from "pathe"

import { resolveBinaryPath } from "../../utils/pkg.js"

export const tunnel = defineCommand({
  meta: {
    name: "tunnel",
    description:
      "Pair a local Cloudflare Tunnel (cloudflared) to expose your Nuxt server and test webhooks",
  },
  args: {
    cwd: {
      type: "string",
      description: "Working directory",
      default: ".",
    },
    port: {
      type: "string",
      description: "Local port running the Nuxt dev server",
      default: "3000",
    },
    url: {
      type: "string",
      description: "Local upstream URL to expose",
    },
    name: {
      type: "string",
      description: "Optional named Cloudflare Tunnel",
    },
    token: {
      type: "string",
      description: "Optional Cloudflare Tunnel token for persistent tunnels",
    },
  },
  async run({ args }) {
    const cwd = resolve(process.cwd(), args.cwd)
    const localPort = args.port || "3000"
    const targetUrl = args.url || `http://localhost:${localPort}`

    console.log(`\n🚇 [flare] Initializing Cloudflare Tunnel for ${targetUrl}...\n`)

    const cloudflaredBin =
      resolveBinaryPath("cloudflared", cwd) ||
      (process.platform === "win32" ? "cloudflared.exe" : "cloudflared")

    const tunnelArgs: string[] = []
    if (args.token) {
      tunnelArgs.push("tunnel", "run", "--token", args.token)
    } else {
      // Quick Tunnel (trycloudflare.com)
      tunnelArgs.push("tunnel", "--url", targetUrl)
    }

    let child
    if (
      process.platform === "win32" &&
      (cloudflaredBin.endsWith(".cmd") || cloudflaredBin.endsWith(".bat"))
    ) {
      const cmd = process.env.ComSpec || "cmd.exe"
      child = spawn(cmd, ["/d", "/s", "/c", cloudflaredBin, ...tunnelArgs], {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
      })
    } else {
      child = spawn(cloudflaredBin, tunnelArgs, {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
      })
    }

    let publicUrl = ""

    const parseOutput = (data: Buffer | string) => {
      const text = data.toString()
      // cloudflared outputs quick tunnel URL like: https://xxxx-xxxx-xxxx.trycloudflare.com
      const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/)
      if (match && !publicUrl) {
        publicUrl = match[0]
        console.log(`═══════════════════════════════════════════════════════════════`)
        console.log(`🎉 Cloudflare Tunnel Established!`)
        console.log(`🌐 Public URL:   ${publicUrl}`)
        console.log(`🏠 Local Server: ${targetUrl}`)
        console.log(`───────────────────────────────────────────────────────────────`)
        console.log(`🔗 Ready Webhook Endpoints for Testing:`)
        console.log(`   • GitHub:       ${publicUrl}/api/auth/github/callback`)
        console.log(`   • Email Inbound:${publicUrl}/api/mail/inbound`)
        console.log(`═══════════════════════════════════════════════════════════════\n`)
        console.log("Press Ctrl+C to stop the tunnel.\n")
      }
    }

    child.stdout?.on("data", parseOutput)
    child.stderr?.on("data", parseOutput)

    child.on("error", (err: any) => {
      if (err?.code === "ENOENT") {
        console.error("❌ [flare] 'cloudflared' CLI was not found on your system.")
        console.error("👉 Install it with:")
        console.error(
          "   • Windows: winget install Cloudflare.cloudflared (or choco install cloudflared)",
        )
        console.error("   • macOS:   brew install cloudflare/cloudflare/cloudflared")
        console.error(
          "   • Linux:   https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/\n",
        )
      } else {
        console.error("❌ [flare] Cloudflare Tunnel failed:", err.message)
      }
    })

    await new Promise<void>((resolvePromise) => {
      child.on("close", () => resolvePromise())
      process.on("SIGINT", () => {
        child.kill("SIGINT")
        resolvePromise()
      })
    })
  },
})
