import { describe, it, expect } from "vite-plus/test"

import {
  validateCommentContent,
  checkCommentContent,
  extractUrlsAndDomains,
} from "../src/runtime/server/utils/comments-filter"
import type { CommentsModerationConfig } from "../src/types"

// ---------------------------------------------------------------------------
// Helper: expect a 400 createError to be thrown
// ---------------------------------------------------------------------------
function expectBlocked(content: string, cfg: CommentsModerationConfig = {}): void {
  expect(() => validateCommentContent(content, cfg)).toThrow()
}

function expectAllowed(content: string, cfg: CommentsModerationConfig = {}): void {
  expect(() => validateCommentContent(content, cfg)).not.toThrow()
}

// ---------------------------------------------------------------------------
// extractUrlsAndDomains
// ---------------------------------------------------------------------------
describe("extractUrlsAndDomains", () => {
  it("extracts plain http URL", () => {
    const { urls, domains } = extractUrlsAndDomains("check https://example.com/page out")
    expect(urls).toHaveLength(1)
    expect(domains[0]).toBe("example.com")
  })

  it("extracts bare www URL", () => {
    const { domains } = extractUrlsAndDomains("visit www.example.com today")
    expect(domains[0]).toBe("example.com")
  })

  it("strips subdomains to apex", () => {
    const { domains } = extractUrlsAndDomains("https://sub.deep.pornhub.com/x")
    expect(domains[0]).toBe("pornhub.com")
  })

  it("normalizes [dot] obfuscation", () => {
    const { normalized } = extractUrlsAndDomains("pornhub[dot]com")
    expect(normalized).toContain("pornhub.com")
  })

  it("normalizes (dot) obfuscation", () => {
    const { normalized } = extractUrlsAndDomains("pornhub(dot)com")
    expect(normalized).toContain("pornhub.com")
  })

  it("normalizes [.] obfuscation", () => {
    const { normalized } = extractUrlsAndDomains("pornhub[.]com")
    expect(normalized).toContain("pornhub.com")
  })

  it("removes zero-width spaces", () => {
    const { normalized } = extractUrlsAndDomains("porn\u200Bhub.com")
    expect(normalized).not.toContain("\u200B")
  })

  it("handles multiple URLs", () => {
    const { urls } = extractUrlsAndDomains("see https://nuxt.com and https://vue.dev for details")
    expect(urls).toHaveLength(2)
  })
})

// ---------------------------------------------------------------------------
// Adult domain Set — hard-block known platforms
// ---------------------------------------------------------------------------
describe("validateCommentContent — adult domain blocking", () => {
  it("blocks pornhub.com", () => {
    expectBlocked("check out http://pornhub.com/video/123")
  })

  it("blocks xvideos.com", () => {
    expectBlocked("https://xvideos.com/something")
  })

  it("blocks xnxx.com", () => {
    expectBlocked("link: https://xnxx.com")
  })

  it("blocks xhamster.com", () => {
    expectBlocked("https://xhamster.com/videos/something")
  })

  it("blocks chaturbate.com", () => {
    expectBlocked("live at https://chaturbate.com/model")
  })

  it("blocks onlyfans.com", () => {
    expectBlocked("subscribe at https://onlyfans.com/creator")
  })

  it("blocks redtube.com", () => {
    expectBlocked("https://redtube.com/abc")
  })

  it("blocks spankbang.com", () => {
    expectBlocked("https://spankbang.com/xyz")
  })

  it("blocks www. prefix variant", () => {
    expectBlocked("www.chaturbate.com is live")
  })

  it("blocks subdomain variant (strips to apex)", () => {
    expectBlocked("https://www2.pornhub.com")
  })

  it("blocks bare adult domain without http or www (e.g. df6.org)", () => {
    expectBlocked("check out df6.org today")
  })
})

// ---------------------------------------------------------------------------
// Defloration / virginity-loss networks
// ---------------------------------------------------------------------------
describe("validateCommentContent — defloration sites", () => {
  it("blocks df6.org with https", () => {
    expectBlocked("https://df6.org/video/123")
  })

  it("blocks bare df6.org", () => {
    expectBlocked("visit df6.org for content")
  })

  it("blocks www.df6.org", () => {
    expectBlocked("go to www.df6.org")
  })

  it("blocks other df network mirrors (df1.org, df7.org)", () => {
    expectBlocked("link: https://df1.org")
    expectBlocked("link: https://df7.org")
  })

  it("blocks defloration.net", () => {
    expectBlocked("https://defloration.net/gallery")
  })

  it("blocks defloration.biz", () => {
    expectBlocked("https://defloration.biz")
    expectBlocked("defloration.biz")
  })

  it("blocks defloration.tv", () => {
    expectBlocked("https://defloration.tv")
  })

  it("blocks deflowered.com", () => {
    expectBlocked("https://deflowered.com")
  })

  it("blocks cherrypop.com", () => {
    expectBlocked("https://cherrypop.com/v")
  })

  it("blocks firstanalquest.com", () => {
    expectBlocked("https://firstanalquest.com")
  })

  it("blocks df6 with [dot] obfuscation", () => {
    expectBlocked("df6 [dot] org")
  })
})

// ---------------------------------------------------------------------------
// Virgin / first-time adult platforms
// ---------------------------------------------------------------------------
describe("validateCommentContent — virgin adult sites", () => {
  it("blocks virgins.com", () => {
    expectBlocked("https://virgins.com/watch")
  })

  it("blocks sweetvirgins.com", () => {
    expectBlocked("https://sweetvirgins.com/gallery")
  })

  it("blocks innocentvirgins.com", () => {
    expectBlocked("https://innocentvirgins.com")
  })

  it("blocks bare virgins.com", () => {
    expectBlocked("visit virgins.com today")
  })

  it("blocks virginfetish.com", () => {
    expectBlocked("https://virginfetish.com")
  })

  it("blocks virginxxx.com", () => {
    expectBlocked("https://virginxxx.com")
  })
})

// ---------------------------------------------------------------------------
// Adult TLD regex
// ---------------------------------------------------------------------------
describe("validateCommentContent — adult TLD blocking", () => {
  it("blocks .xxx TLD", () => {
    expectBlocked("https://example.xxx/something")
  })

  it("blocks .porn TLD", () => {
    expectBlocked("https://free.porn")
  })

  it("blocks .adult TLD", () => {
    expectBlocked("https://videos.adult")
  })

  it("blocks .sex TLD", () => {
    expectBlocked("http://my.sex/videos")
  })

  it("blocks .cam TLD", () => {
    expectBlocked("http://free-cams.cam")
  })

  it("blocks .tube TLD", () => {
    expectBlocked("https://fun.tube/x")
  })

  it("blocks .fetish TLD", () => {
    expectBlocked("https://my.fetish/page")
  })

  it("blocks .hentai TLD", () => {
    expectBlocked("http://anime.hentai")
  })
})

// ---------------------------------------------------------------------------
// Obfuscation detection
// ---------------------------------------------------------------------------
describe("validateCommentContent — obfuscation", () => {
  it("blocks pornhub[dot]com", () => {
    expectBlocked("http://pornhub[dot]com/video")
  })

  it("blocks pornhub(dot)com", () => {
    expectBlocked("http://pornhub(dot)com/video")
  })

  it("blocks pornhub[.]com", () => {
    expectBlocked("http://pornhub[.]com/video")
  })

  it("blocks xvideos[dot]com with www", () => {
    expectBlocked("www.xvideos[dot]com/abc")
  })

  it("blocks adult TLD via obfuscated form", () => {
    expectBlocked("https://example[dot]xxx/page")
  })
})

// ---------------------------------------------------------------------------
// Link count guard
// ---------------------------------------------------------------------------
describe("validateCommentContent — maxLinks", () => {
  it("allows 2 safe links with default maxLinks (2)", () => {
    expectAllowed("see https://nuxt.com and https://vue.dev for more")
  })

  it("blocks 3 links when maxLinks = 2 (default)", () => {
    expectBlocked("a https://nuxt.com b https://vue.dev c https://vitejs.dev d")
  })

  it("blocks any link when maxLinks = 0", () => {
    expectBlocked("https://nuxt.com is great", { maxLinks: 0 })
  })

  it("allows 1 link when maxLinks = 0 is NOT set (default = 2)", () => {
    expectAllowed("see https://nuxt.com")
  })

  it("allows 5 links when maxLinks = 5", () => {
    expectAllowed(
      "a https://nuxt.com b https://vue.dev c https://vitejs.dev d https://vite.dev e https://github.com",
      { maxLinks: 5 },
    )
  })

  it("blocks 6 links when maxLinks = 5", () => {
    expectBlocked(
      "a https://nuxt.com b https://vue.dev c https://vitejs.dev d https://vite.dev e https://github.com f https://npmjs.com",
      { maxLinks: 5 },
    )
  })
})

// ---------------------------------------------------------------------------
// Custom blocked domains
// ---------------------------------------------------------------------------
describe("validateCommentContent — blockedDomains", () => {
  it("blocks a user-defined domain", () => {
    expectBlocked("check https://myspamsite.com/promo", {
      blockedDomains: ["myspamsite.com"],
    })
  })

  it("blocks user domain regardless of www prefix", () => {
    expectBlocked("https://www.myspamsite.com/promo", {
      blockedDomains: ["myspamsite.com"],
    })
  })

  it("does NOT block a domain not in the list", () => {
    expectAllowed("check https://nuxt.com", {
      blockedDomains: ["myspamsite.com"],
    })
  })

  it("handles empty blockedDomains gracefully", () => {
    expectAllowed("https://nuxt.com", { blockedDomains: [] })
  })
})

// ---------------------------------------------------------------------------
// Custom blocked keywords
// ---------------------------------------------------------------------------
describe("validateCommentContent — blockedKeywords", () => {
  it("blocks a comment containing a blocked keyword", () => {
    expectBlocked("looking for escorts downtown", {
      blockedKeywords: ["escorts"],
    })
  })

  it("is case-insensitive for keywords", () => {
    expectBlocked("ESCORTS available tonight", {
      blockedKeywords: ["escorts"],
    })
  })

  it("does not block when keyword is absent", () => {
    expectAllowed("great post, thanks!", { blockedKeywords: ["escorts"] })
  })

  it("handles multiple blocked keywords", () => {
    expectBlocked("casino bonus code CHEAP", {
      blockedKeywords: ["casino", "cheap"],
    })
  })
})

// ---------------------------------------------------------------------------
// blockAdultContent: false — bypass entire filter
// ---------------------------------------------------------------------------
describe("validateCommentContent — blockAdultContent: false", () => {
  it("allows an adult domain link when filter is disabled", () => {
    expectAllowed("https://pornhub.com", { blockAdultContent: false })
  })

  it("allows an adult TLD link when filter is disabled", () => {
    expectAllowed("https://example.xxx", { blockAdultContent: false })
  })

  it("ignores maxLinks when filter is disabled", () => {
    // 10 safe links — normally blocked at default maxLinks=2 when filter active,
    // but with blockAdultContent:false the whole check is skipped
    expectAllowed(
      "a https://a.com b https://b.com c https://c.com d https://d.com e https://e.com f https://f.com g https://g.com h https://h.com i https://i.com j https://j.com",
      { blockAdultContent: false },
    )
  })

  it("ignores blockedKeywords when filter is disabled", () => {
    expectAllowed("escorts nearby", {
      blockAdultContent: false,
      blockedKeywords: ["escorts"],
    })
  })
})

// ---------------------------------------------------------------------------
// Safe / legitimate content — must NOT be blocked
// ---------------------------------------------------------------------------
describe("validateCommentContent — safe content", () => {
  it("allows a plain comment with no links", () => {
    expectAllowed("Great article, thanks for sharing!")
  })

  it("allows nuxt.com", () => {
    expectAllowed("Read the docs at https://nuxt.com")
  })

  it("allows github.com", () => {
    expectAllowed("Source: https://github.com/nuxt/nuxt")
  })

  it("allows two safe links (default maxLinks)", () => {
    expectAllowed("See https://nuxt.com and https://vue.dev")
  })

  it("allows an empty string", () => {
    expectAllowed("")
  })

  it("allows plain text mentioning a word like 'cam' without a URL", () => {
    // 'cam' as a word inside text should not trigger, only as part of a URL TLD
    expectAllowed("I saw him on webcam during the event")
  })
})

// ---------------------------------------------------------------------------
// action: "quarantine" vs "reject"
// ---------------------------------------------------------------------------
describe("validateCommentContent — action: quarantine", () => {
  it("does not throw when action is quarantine on adult link violation", () => {
    const result = validateCommentContent("visit https://pornhub.com", {
      action: "quarantine",
    })
    expect(result.valid).toBe(false)
    expect(result.violation?.rule).toBe("adult_domain")
    expect(result.violation?.message).toContain("Links to adult content are not allowed")
  })

  it("does not throw on maxLinks violation under quarantine", () => {
    const result = validateCommentContent(
      "a https://nuxt.com b https://vue.dev c https://vitejs.dev",
      {
        action: "quarantine",
        maxLinks: 2,
      },
    )
    expect(result.valid).toBe(false)
    expect(result.violation?.rule).toBe("max_links")
  })

  it("does not throw on keyword violation under quarantine", () => {
    const result = validateCommentContent("hire escorts now", {
      action: "quarantine",
      blockedKeywords: ["escorts"],
    })
    expect(result.valid).toBe(false)
    expect(result.violation?.rule).toBe("blocked_keyword")
  })

  it("returns valid: true when content is clean under quarantine", () => {
    const result = validateCommentContent("Great post on https://nuxt.com", {
      action: "quarantine",
    })
    expect(result.valid).toBe(true)
    expect(result.violation).toBeUndefined()
  })

  it("throws when action is reject (default) on adult link violation", () => {
    expect(() => validateCommentContent("https://pornhub.com", { action: "reject" })).toThrow()
  })
})

// ---------------------------------------------------------------------------
// checkCommentContent pure helper
// ---------------------------------------------------------------------------
describe("checkCommentContent", () => {
  it("returns violation for defloration.biz without throwing", () => {
    const result = checkCommentContent("see defloration.biz", {})
    expect(result.valid).toBe(false)
    expect(result.violation?.rule).toBe("adult_domain")
  })

  it("returns valid: true for normal comment", () => {
    const result = checkCommentContent("Hello world, this is a clean comment", {})
    expect(result.valid).toBe(true)
    expect(result.violation).toBeUndefined()
  })
})
