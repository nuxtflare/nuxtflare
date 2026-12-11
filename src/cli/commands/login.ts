import { defineCommand } from "citty"

import { ensurePackage, spawnBinSync } from "../../utils/pkg.js"
import { getWranglerBin } from "../utils.js"

export const login = defineCommand({
  meta: {
    name: "login",
    description: "Authenticate with Cloudflare via browser OAuth (powered by Wrangler)",
  },
  args: {
    browser: {
      type: "boolean",
      description:
        "Automatically open the link in your default browser (use --no-browser for headless environments)",
      default: true,
    },
  },
  async run({ args }) {
    console.log("🔐 [flare] Authenticating with Cloudflare...")
    console.log("   After login, your credentials will be stored in ~/.wrangler/config/\n")

    await ensurePackage("wrangler", {
      purpose: "authenticating with Cloudflare",
    })
    const wrangler = getWranglerBin()

    const wranglerArgs = ["login"]
    if (!args.browser) {
      wranglerArgs.push("--no-browser")
    }

    const result = spawnBinSync(wrangler, wranglerArgs, {
      stdio: "inherit",
      env: process.env,
    })

    if (result.status !== 0) {
      console.error("\n❌ [flare] Login failed. Please try again or check your network connection.")
      process.exit(result.status ?? 1)
    }

    console.log("\n✅ [flare] Successfully authenticated with Cloudflare!")
    console.log("   Run `nf whoami` to verify your account.\n")
  },
})

export const logout = defineCommand({
  meta: {
    name: "logout",
    description: "Log out of Cloudflare and revoke OAuth credentials",
  },
  args: {},
  async run() {
    console.log("🔓 [flare] Logging out of Cloudflare...")

    await ensurePackage("wrangler", {
      purpose: "logging out of Cloudflare",
    })
    const wrangler = getWranglerBin()

    const result = spawnBinSync(wrangler, ["logout"], {
      stdio: "inherit",
      env: process.env,
    })

    if (result.status !== 0) {
      console.error("\n❌ [flare] Logout failed. You may not have been logged in.")
      process.exit(result.status ?? 1)
    }

    console.log("\n✅ [flare] Successfully logged out of Cloudflare.")
    console.log("   To re-authenticate, run `nf login` or set CLOUDFLARE_API_TOKEN in .env\n")
  },
})

export const whoami = defineCommand({
  meta: {
    name: "whoami",
    description: "Show the currently authenticated Cloudflare account",
  },
  args: {},
  async run() {
    await ensurePackage("wrangler", {
      purpose: "checking Cloudflare account status",
    })
    const wrangler = getWranglerBin()

    const result = spawnBinSync(wrangler, ["whoami"], {
      stdio: "inherit",
      env: process.env,
    })

    if (result.status !== 0) {
      console.error(
        "\n❌ [flare] Not authenticated. Run `nf login` or set CLOUDFLARE_API_TOKEN in .env\n",
      )
      process.exit(result.status ?? 1)
    }
  },
})
