import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { describe, expect, it } from "vite-plus/test"

import { FEATURE_DEPS, getFeatureNames, resolveFeatureInstall } from "../src/utils/features"

describe("FEATURE_DEPS & resolveFeatureInstall", () => {
  it("resolves known feature names to pinned specs", () => {
    expect(resolveFeatureInstall("shiki")).toEqual({
      label: "shiki",
      dependencies: ["shiki@4.6.1"],
      devDependencies: [],
    })

    expect(resolveFeatureInstall("drizzle")).toEqual({
      label: "drizzle",
      dependencies: ["drizzle-orm@1.0.0-rc.6"],
      devDependencies: ["drizzle-kit@1.0.0-rc.6", "drizzle-seed@1.0.0-rc.5"],
    })
  })

  it("resolves individual pinned package names", () => {
    expect(resolveFeatureInstall("drizzle-orm")).toEqual({
      label: "drizzle-orm",
      dependencies: ["drizzle-orm@1.0.0-rc.6"],
      devDependencies: [],
    })

    expect(resolveFeatureInstall("drizzle-kit")).toEqual({
      label: "drizzle-kit",
      dependencies: [],
      devDependencies: ["drizzle-kit@1.0.0-rc.6"],
    })
  })

  it("returns null for unknown features", () => {
    expect(resolveFeatureInstall("nonexistent-feature")).toBeNull()
  })

  it("lists all feature names", () => {
    const names = getFeatureNames()
    expect(names).toContain("shiki")
    expect(names).toContain("drizzle")
    expect(names).toContain("webauthn")
  })

  it("keeps pinned versions aligned with package.json", () => {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8"))
    const allDeclared: Record<string, string> = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
    }

    for (const def of Object.values(FEATURE_DEPS)) {
      const maps = [def.dependencies, "devDependencies" in def ? def.devDependencies : {}]
      for (const map of maps) {
        for (const [name, version] of Object.entries(map)) {
          if (allDeclared[name]) {
            expect(allDeclared[name].replace(/^\^/, "")).toBe(version.replace(/^\^/, ""))
          }
        }
      }
    }
  })
})
