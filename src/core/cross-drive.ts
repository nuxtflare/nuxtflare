import type { Nuxt } from "@nuxt/schema"

export async function patchCrossDrivePaths(nuxt: Nuxt): Promise<void> {
  // Cross-drive Windows fix: when flare is linked across different drive letters (e.g. D: and F:),
  // Node's path.relative(rootDir, path) returns an absolute drive path (F:/...) because relative paths
  // cannot cross drives on Windows. Nuxt's isIgnored() passes this to ignore.ignores(), which throws
  // "RangeError: path should be a `path.relative()`d string". We patch nuxt._ignore and ignore prototype.
  const patchIgnoreInstance = (ig: any) => {
    if (!ig || ig.__flare_cross_drive_patched) return
    ig.__flare_cross_drive_patched = true
    const origIgnores = ig.ignores?.bind(ig)
    if (origIgnores) {
      ig.ignores = (pathname: string) => {
        if (
          typeof pathname === "string" &&
          (/^[a-zA-Z]:[/\\]/.test(pathname) || pathname.startsWith("/"))
        ) {
          return false
        }
        try {
          return origIgnores(pathname)
        } catch {
          return false
        }
      }
    }
    const origTest = ig._test?.bind(ig)
    if (origTest) {
      ig._test = function (pathname: string, cache: any, checkUnignored: any, slices: any) {
        if (
          typeof pathname === "string" &&
          (/^[a-zA-Z]:[/\\]/.test(pathname) || pathname.startsWith("/"))
        ) {
          return { ignored: false, unignored: false }
        }
        try {
          return origTest(pathname, cache, checkUnignored, slices)
        } catch {
          return { ignored: false, unignored: false }
        }
      }
    }
  }

  let _rawIgnore = (nuxt as any)._ignore
  patchIgnoreInstance(_rawIgnore)
  Object.defineProperty(nuxt, "_ignore", {
    configurable: true,
    enumerable: true,
    get() {
      return _rawIgnore
    },
    set(val) {
      patchIgnoreInstance(val)
      _rawIgnore = val
    },
  })

  try {
    const dynamicImport = new Function("m", "return import(m)")
    const ignorePkg: any = await dynamicImport("ignore")
      .then((m: any) => m.default || m)
      .catch(() => null)
    if (ignorePkg) {
      const proto = typeof ignorePkg === "function" ? Object.getPrototypeOf(ignorePkg()) : null
      if (proto && !proto.__flare_cross_drive_patched) {
        proto.__flare_cross_drive_patched = true
        const origProtoTest = proto._test
        if (origProtoTest) {
          proto._test = function (pathname: string, cache: any, checkUnignored: any, slices: any) {
            if (
              typeof pathname === "string" &&
              (/^[a-zA-Z]:[/\\]/.test(pathname) || pathname.startsWith("/"))
            ) {
              return { ignored: false, unignored: false }
            }
            try {
              return origProtoTest.call(this, pathname, cache, checkUnignored, slices)
            } catch {
              return { ignored: false, unignored: false }
            }
          }
        }
        const origProtoIgnores = proto.ignores
        if (origProtoIgnores) {
          proto.ignores = function (pathname: string) {
            if (
              typeof pathname === "string" &&
              (/^[a-zA-Z]:[/\\]/.test(pathname) || pathname.startsWith("/"))
            ) {
              return false
            }
            try {
              return origProtoIgnores.call(this, pathname)
            } catch {
              return false
            }
          }
        }
      }
    }
  } catch {}
}
