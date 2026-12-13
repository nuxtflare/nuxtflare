import { cpSync, existsSync, mkdirSync } from "node:fs"

import { defineBuildConfig } from "unbuild"

export default defineBuildConfig({
  entries: [
    "src/module",
    {
      input: "src/cli/index",
      declaration: false,
    },
    {
      input: "src/runtime/",
      outDir: "dist/runtime",
      format: "esm",
      ext: "mjs",
      declaration: false,
      // Exclude .vue files — Nuxt compiles them at app build time, not module build time
    },
    {
      input: "src/fate/index",
      outDir: "dist/fate",
      format: "esm",
      ext: "mjs",
      declaration: false,
    },
  ],
  declaration: false,
  clean: true,
  failOnWarn: false,
  externals: [
    "@nuxt/kit",
    "@nuxt/schema",
    "nuxt",
    "nitro",
    "unstorage",
    "wrangler",
    "drizzle-orm",
    "drizzle-orm/d1",
    "drizzle-orm/sqlite-core",
    "drizzle-orm/pg-core",
    "drizzle-orm/mysql-core",
    "drizzle-kit",
    "@cloudflare/puppeteer",
    "zod",
    "jiti",
    "#flare/db/schema",
    /^#flare\/.*/,
  ],
  hooks: {
    "build:done": () => {
      // Copy Vue SFC files verbatim — unbuild/mkdist can't transform them without vue-sfc-transformer.
      // Nuxt will compile them at app build time, so we just need them present in dist/.
      if (existsSync("src/runtime/app/pages")) {
        mkdirSync("dist/runtime/app/pages", { recursive: true })
        cpSync("src/runtime/app/pages", "dist/runtime/app/pages", { recursive: true })
      }
      if (existsSync("src/runtime/app/components")) {
        mkdirSync("dist/runtime/app/components", { recursive: true })
        cpSync("src/runtime/app/components", "dist/runtime/app/components", { recursive: true })
      }
      console.log("✓ Copied Vue SFC pages and components to dist/runtime/app/")
    },
  },
})
