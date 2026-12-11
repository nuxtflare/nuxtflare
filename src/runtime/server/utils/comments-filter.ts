/**
 * Comment content filter — blocks adult website links and banned keywords.
 *
 * Design decisions:
 *
 * - O(1) Set<string> hash lookup for adult domain matching (no loop over list)
 * - Adult TLD regex catches millions of sites not in the explicit set
 * - Obfuscation normalization: handles [dot], (dot), [.], zero-width chars
 * - Hard-rejects with HTTP 400 (no silent spam quarantine)
 * - Works on Cloudflare Workers edge — zero I/O, no fetch, no fs
 */

import { createError } from "nuxt/server"

import type { CommentsModerationConfig } from "../../../types"

// ─── Adult TLD Regex ──────────────────────────────────────────────────────────
// Catches any domain under a known adult-oriented TLD.
// This covers millions of sites without storing each one.
const ADULT_TLDS_RE =
  /\.(xxx|porn|adult|sex|cam|cams|tube|fetish|dating|camgirl|camsite|sexchat|xxxvideo|freeporn|hentai|nudist|erotic|redlight|lust|milf|dick|cock|pussy|bdsm|bondage|swingers|escort|stripper|peep|perv|nasty|slutty|horny|naughty|kinky|orgy|cum|cumshot|anal|blowjob|deepthroat|gangbang|threesome|handjob)(\b|\/|$)/i

// ─── Adult Domain Set ─────────────────────────────────────────────────────────
// O(1) hash set of top adult platforms, networks, and aggregators.
// Always store the apex domain (no www., no path).
const ADULT_DOMAINS: ReadonlySet<string> = new Set([
  // ── Tube / video aggregators ────────────────────────────────────────────────
  "pornhub.com",
  "xvideos.com",
  "xnxx.com",
  "xhamster.com",
  "redtube.com",
  "youporn.com",
  "tube8.com",
  "spankbang.com",
  "txxx.com",
  "beeg.com",
  "drtuber.com",
  "tnaflix.com",
  "vporn.com",
  "nuvid.com",
  "porndig.com",
  "hclips.com",
  "porntrex.com",
  "porn.com",
  "sex.com",
  "fuq.com",
  "heavy-r.com",
  "daftsex.com",
  "xcafe.com",
  "tubegalore.com",
  "pornktube.com",
  "anysex.com",
  "pornhat.com",
  "porngo.com",
  "porntube.com",
  "pornbox.com",
  "crazyshit.com",
  "porno.com",
  "xmovies8.tv",
  "xozilla.com",
  "pornone.com",
  "eporner.com",
  "fapdu.com",
  "pornrabbit.com",
  "hardsextube.com",
  "slutload.com",
  "pornoxo.com",
  "pornhd.com",
  "pornhd3x.com",
  "helixstudios.com",
  "porn300.com",
  "4tube.com",
  "extremetube.com",
  "keezmovies.com",
  "mofosex.com",
  "pornerbros.com",
  "pornsharing.com",
  "videosection.com",
  "yobt.tv",
  "cliphunter.com",
  "moviefap.com",
  "naughtyamerica.com",
  "worldsex.com",
  "wetplace.com",
  "jizzhut.com",
  "gaytube.com",
  "gaymaletube.com",
  "xtube.com",
  "men.com",
  "seancody.com",
  "cockyboys.com",
  "bel-ami.com",
  "fakings.com",
  "fakehub.com",
  "fakehospital.com",
  "fakeagent.com",
  "fakedriving.com",
  "mofos.com",
  "blacked.com",
  "blackedraw.com",
  "tushy.com",
  "vixen.com",
  "deeper.com",
  "slayed.com",
  "povd.com",
  "mylf.com",
  "evilangel.com",
  "wicked.com",
  "penthouse.com",
  "hustler.com",
  "playboyplus.com",
  "playboy.com",
  // ── Studios / networks ──────────────────────────────────────────────────────
  "brazzers.com",
  "bangbros.com",
  "realitykings.com",
  "digitalplayground.com",
  "kink.com",
  "wankz.com",
  "privatecastings.com",
  "private.com",
  "21sextury.com",
  "21naturals.com",
  "21sextreme.com",
  "devilsfilm.com",
  "purexxxfilms.com",
  "girlfriendsfilms.com",
  "girlfriends.com",
  "ddfnetwork.com",
  "ddfbusty.com",
  "wearehairy.com",
  "scoreland.com",
  "divinebreasts.com",
  "xlgirls.com",
  "boundhub.com",
  "hogtied.com",
  "device-bondage.com",
  "publichomemovies.com",
  "publicpickups.com",
  "publicsexadventures.com",
  "nubiles.net",
  "nubiles-porn.com",
  "girlsway.com",
  "sweetsinner.com",
  "sweetheartvideo.com",
  "dorcelclub.com",
  "lustandpassion.com",
  "julesjordan.com",
  "adulttimeoriginals.com",
  "adulttime.com",
  "aebn.net",
  "hotmovies.com",
  "gamelink.com",
  "paxum.com",
  // ── Cam / live sites ────────────────────────────────────────────────────────
  "chaturbate.com",
  "myfreecams.com",
  "bongacams.com",
  "stripchat.com",
  "livejasmin.com",
  "cam4.com",
  "flirt4free.com",
  "streamate.com",
  "ifriends.com",
  "imlive.com",
  "sexier.com",
  "cheapsexcams.com",
  "xcams.com",
  "camcontacts.com",
  "camseek.tv",
  "camwhores.tv",
  "naked.com",
  "camsoda.com",
  "jasmin.com",
  "homewebcamvideos.com",
  "dirtyroulette.com",
  "dirtychat.com",
  "sexcamly.com",
  "cambb.com",
  "amateur.tv",
  "mylivecam.com",
  "stripcamfun.com",
  // ── Creator / clip stores ───────────────────────────────────────────────────
  "onlyfans.com",
  "manyvids.com",
  "clips4sale.com",
  "iwantclips.com",
  "niteflirt.com",
  "fancentro.com",
  "fansly.com",
  "unfiltrd.com",
  "4my.fans",
  "loyalfans.com",
  "frisk.chat",
  "pocketsocial.com",
  "justfor.fans",
  "suicidegirls.com",
  "modelcentro.com",
  "benaughty.com",
  "flirt.com",
  "fabswingers.com",
  "swinglifestyle.com",
  "kasidie.com",
  "adultfriendfinder.com",
  "alt.com",
  "fetlife.com",
  "collarspace.com",
  "bdsmlr.com",
  "recon.com",
  "scruff.com",
  // ── Escort / dating ─────────────────────────────────────────────────────────
  "eros.com",
  "slixa.com",
  "listcrawler.com",
  "adultsearch.com",
  "megapersonals.eu",
  "skipthegames.com",
  "tryst.link",
  "erosads.com",
  "ashley-madison.com",
  "ashleymadison.com",
  "victoria-milan.com",
  "ilikeq.com",
  "xcheaters.com",
  "affairalert.com",
  "instabang.com",
  "fuckbook.com",
  "arousr.com",
  "erotixapp.com",
  "cougarlife.com",
  "milfplay.com",
  "xmatch.com",
  "passion.com",
  // ── Hentai / anime / illustration ───────────────────────────────────────────
  "hentai-foundry.com",
  "nhentai.net",
  "e-hentai.org",
  "exhentai.org",
  "fakku.net",
  "gelbooru.com",
  "rule34.xxx",
  "rule34.paheal.net",
  "danbooru.donmai.us",
  "sankakucomplex.com",
  "lolibooru.moe",
  "tbib.org",
  "xbooru.com",
  "hypnohub.net",
  "furaffinity.net",
  "e621.net",
  "inkbunny.net",
  "sofurry.com",
  "weasyl.com",
  "literotica.com",
  "lushstories.com",
  "asstr.org",
  "adult-fanfiction.org",
  // ── Image boards ────────────────────────────────────────────────────────────
  "4chan.org", // /b/, /gif/, /hc/, etc.
  "8chan.moe",
  "8kun.top",
  "motherless.com",
  "imagefap.com",
  "pornpics.com",
  "babecock.com",
  "babestube.com",
  "bigboobsalert.com",
  "bustybloom.com",
  // ── Gay ─────────────────────────────────────────────────────────────────────
  "manhunt.net",
  "adam4adam.com",
  "squirt.org",
  "barebackrt.com",
  "gayporn.com",
  "boysfood.com",
  "dudesnude.com",
  "thisvid.com",
  // ── Mature / BBW / niche ─────────────────────────────────────────────────────
  "bbwsex.com",
  "fatmomtube.com",
  "maturetube.com",
  "olderwomansex.com",
  "grannysex.com",
  "pornmature.com",
  "bigtitsroundasses.com",
  "bigboobsadventure.com",
  "lingeriequeens.com",
  // ── Defloration / virginity-loss networks & sites ────────────────────────────
  "df1.org",
  "df2.org",
  "df3.org",
  "df4.org",
  "df5.org",
  "df6.org",
  "df7.org",
  "df8.org",
  "df9.org",
  "df1.net",
  "df2.net",
  "df3.net",
  "df4.net",
  "df5.net",
  "df6.net",
  "df7.net",
  "df8.net",
  "df9.net",
  "df1.com",
  "df2.com",
  "df3.com",
  "df4.com",
  "df5.com",
  "df6.com",
  "df7.com",
  "df8.com",
  "df9.com",
  "df6.biz",
  "df6.tv",
  "defloration.biz",
  "defloration.net",
  "defloration.org",
  "defloration.com",
  "defloration.tv",
  "defloration.xxx",
  "defloration.info",
  "defloration.me",
  "defloration.cc",
  "defloration.ws",
  "defloration.to",
  "defloration.club",
  "defloration.online",
  "defloration.video",
  "defloration.vip",
  "defloration.life",
  "defloration.link",
  "defloration.site",
  "defloration.top",
  "defloration.eu",
  "defloration.pro",
  "defloration-video.com",
  "deflorationmovies.com",
  "deflorationtube.com",
  "deflorationraw.com",
  "deflorationhub.com",
  "deflowered.com",
  "deflowered.net",
  "deflowered.org",
  "deflowered.biz",
  "defloweredbabes.com",
  "deflowering.net",
  "deflower.net",
  "deflowerher.com",
  "realdefloration.com",
  "firstanalquest.com",
  "firsttimeanal.com",
  "cherrypop.com",
  "cherrypoppers.com",
  "popcherry.com",
  "firstsex.com",
  "myfirstsex.com",
  "firsttimeinternal.com",
  "firsttimefuck.com",
  "lostvirginity.com",
  "loss-of-virginity.com",
  "innocentvirgin.com",
  "takehervirginity.com",
  "virginityloss.com",
  // ── Virgin / first-time adult platforms ──────────────────────────────────────
  "virgins.com",
  "virgins.xxx",
  "virgins.biz",
  "virgins.net",
  "virgins.org",
  "virgins.tv",
  "sweetvirgins.com",
  "innocentvirgins.com",
  "truevirgins.com",
  "teen-virgin.com",
  "purevirgins.com",
  "youngvirgins.com",
  "virginfetish.com",
  "virginpass.com",
  "virginclub.com",
  "virginsporn.com",
  "virginvideo.com",
  "virginteens.com",
  "virginbabes.com",
  "virginarchive.com",
  "virginxxx.com",
  "virginfirsttime.com",
  "firsttimevirgins.com",
  "firsttimegirls.com",
  "firsttimeauditions.com",
  "innocenthigh.com",
  "myfirstsexteacher.com",
  "virginity.xxx",
  "virginity.biz",
  "virginity.com",
  "defloweredvirgins.com",
  // ── Misc adult platforms ─────────────────────────────────────────────────────
  "pornmd.com",
  "smutty.com",
  "redgifs.com",
  "gifsauce.com",
  "gifsgallery.com",
  "nudevista.com",
  "nudography.com",
  "celebjihad.com",
  "mrdeepfakes.com",
  "deepfakes.com",
  "celebsroulette.com",
  "thefappening.so",
  "thefappening.name",
  "jerkmate.com",
  "jerkmategay.com",
  "joyourself.com",
  "pornoreino.com",
  "pelisporno.gratis",
  "xpaja.com",
  "nakedgirls.com",
  "nudegirlspics.com",
  "hotgaylist.com",
  "gaydemon.com",
  "gaypornvideos.xxx",
  "dickflash.com",
  "flashingjungle.com",
  "voyeurweb.com",
  "voyeur-house.tv",
  "voyeur-house.com",
  "reallifecam.com",
  "camarads.com",
  "vsco-girls.com",
  "exhibitionismnude.com",
  "exhibitionistx.com",
  "nakedpublicvoyeur.com",
  "periscoped.com",
  "scrolller.com",
  // ── Payment / billing processors used almost exclusively by adult sites ──────
  "epoch.com",
  "ccbill.com",
  "zombaio.com",
  "segpay.com",
  "verotel.com",
  "mobiusmsp.com",
  // ── Piracy / leaked content ──────────────────────────────────────────────────
  "pornleaks.com",
  "celebleaks.com",
  "anonib.al",
  "anonib.com",
  "leaked.cx",
  "leakedzone.com",
])

// ─── URL extraction helpers ───────────────────────────────────────────────────

/**
 * Normalize common URL obfuscation tricks before URL extraction:
 *
 * - [dot], (dot), [.] → "."
 * - Zero-width chars (U+200B, U+00AD, U+200C, U+200D, U+FEFF)
 * - Unicode lookalike dots (U+2024 ONE DOT LEADER, U+FF0E FULLWIDTH FULL STOP)
 */
function normalizeObfuscation(text: string): string {
  return text
    .replace(/\s*\[\s*dot\s*\]\s*/gi, ".")
    .replace(/\s*\(\s*dot\s*\)\s*/gi, ".")
    .replace(/\s*\[\s*\.\s*\]\s*/g, ".")
    .replace(/\s*\(\s*\.\s*\)\s*/g, ".")
    .replace(/\u200B|\u00AD|\u200C|\u200D|\uFEFF/g, "")
    .replace(/\u2024|\uFF0E/g, ".")
    .replace(/\s*\[\s*\/\s*\]\s*/g, "/") // [/] → /
    .replace(/\s*\(\s*\/\s*\)\s*/g, "/")
}

/**
 * Broad regex that matches http(s):// URLs, bare www. URLs, and bare domain.tld strings.
 * Intentionally lenient so obfuscated variants (and bare domains like df6.org) are caught.
 */
const URL_RE =
  /(?:https?:\/\/|www\.)[^\s<>"'(){}[\]]+|\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|co|cc|tv|me|info|biz|site|xyz|online|top|club|vip|live|pro|dev|app|xxx|porn|adult|sex|cam|cams|tube|fetish|dating|hentai|[a-z]{2})\b(?:\/[^\s<>"'(){}[\]]*)?/gi

/**
 * Extracts the apex (root) domain from a URL string. Strips scheme, www., subdomains, path, query,
 * and fragment. e.g. "https://www.sub.example.com/video/123" → "example.com"
 */
function extractApexDomain(raw: string): string {
  // Add scheme so URL parser works
  const withScheme = raw.startsWith("http") ? raw : `https://${raw}`
  let host: string
  try {
    host = new URL(withScheme).hostname.toLowerCase()
  } catch {
    // Fallback: grab the part before the first /
    host = raw
      .replace(/^https?:\/\//, "")
      .split("/")[0]
      .toLowerCase()
  }
  // Remove port
  host = host.split(":")[0]
  // Strip www. prefix
  host = host.replace(/^www\./, "")
  // Keep only the last two labels (apex domain)
  const parts = host.split(".")
  if (parts.length > 2) {
    return parts.slice(-2).join(".")
  }
  return host
}

// ─── Public API ───────────────────────────────────────────────────────────────

export interface ExtractedContent {
  /** All raw URL matches found in the (normalized) text */
  urls: string[]
  /** Apex domains extracted from each URL */
  domains: string[]
  /** The normalized text (after obfuscation expansion) */
  normalized: string
}

export type ModerationRule =
  | "adult_tld"
  | "adult_domain"
  | "max_links"
  | "blocked_domain"
  | "blocked_keyword"

export interface ModerationViolation {
  rule: ModerationRule
  message: string
  match?: string
}

export interface ModerationCheckResult {
  valid: boolean
  violation?: ModerationViolation
}

/** Normalizes obfuscation and extracts all URLs + apex domains from the comment. */
export function extractUrlsAndDomains(content: string): ExtractedContent {
  const normalized = normalizeObfuscation(content)
  const urls = [...(normalized.matchAll(URL_RE) ?? [])].map((m) => m[0])
  const domains = urls.map(extractApexDomain)
  return { urls, domains, normalized }
}

/**
 * Pure checker: inspects comment text against moderation rules and returns a ModerationCheckResult
 * without throwing.
 */
export function checkCommentContent(
  content: string,
  cfg: CommentsModerationConfig,
): ModerationCheckResult {
  // Skip all checks when adult filtering is explicitly disabled
  if (cfg.blockAdultContent === false) {
    return { valid: true }
  }

  const { urls, domains, normalized } = extractUrlsAndDomains(content)

  // ── 1. Link count guard ──────────────────────────────────────────────────────
  const maxLinks = cfg.maxLinks ?? 2
  if (urls.length > maxLinks) {
    return {
      valid: false,
      violation: {
        rule: "max_links",
        message: `Comments may contain at most ${maxLinks} link${maxLinks === 1 ? "" : "s"}.`,
        match: `${urls.length} links found`,
      },
    }
  }

  // ── 2. Adult TLD check ───────────────────────────────────────────────────────
  for (const url of urls) {
    if (ADULT_TLDS_RE.test(url)) {
      return {
        valid: false,
        violation: {
          rule: "adult_tld",
          message: "Links to adult content are not allowed.",
          match: url,
        },
      }
    }
  }

  // ── 3. Adult domain Set check (O(1) per domain) ───────────────────────────
  for (const domain of domains) {
    if (ADULT_DOMAINS.has(domain)) {
      return {
        valid: false,
        violation: {
          rule: "adult_domain",
          message: "Links to adult content are not allowed.",
          match: domain,
        },
      }
    }
  }

  // ── 4. User-configured extra blocked domains ──────────────────────────────
  if (cfg.blockedDomains && cfg.blockedDomains.length > 0) {
    const blockedSet = new Set(cfg.blockedDomains.map((d) => d.toLowerCase().replace(/^www\./, "")))
    for (const domain of domains) {
      if (blockedSet.has(domain)) {
        return {
          valid: false,
          violation: {
            rule: "blocked_domain",
            message: "This link is not allowed in comments.",
            match: domain,
          },
        }
      }
    }
  }

  // ── 5. User-configured keyword block ─────────────────────────────────────
  if (cfg.blockedKeywords && cfg.blockedKeywords.length > 0) {
    const lowerNorm = normalized.toLowerCase()
    for (const kw of cfg.blockedKeywords) {
      if (lowerNorm.includes(kw.toLowerCase())) {
        return {
          valid: false,
          violation: {
            rule: "blocked_keyword",
            message: "Your comment contains content that is not allowed.",
            match: kw,
          },
        }
      }
    }
  }

  return { valid: true }
}

/**
 * Validates comment content against moderation rules.
 *
 * - If action is "reject" (default) and a violation is found, throws createError({ statusCode: 400
 *   }).
 * - If action is "quarantine" and a violation is found, returns { valid: false, violation } without
 *   throwing.
 * - If valid, returns { valid: true }.
 */
export function validateCommentContent(
  content: string,
  cfg: CommentsModerationConfig,
): ModerationCheckResult {
  const result = checkCommentContent(content, cfg)
  if (!result.valid && result.violation) {
    if (cfg.action === "quarantine") {
      return result
    }
    throw createError({
      statusCode: 400,
      statusMessage: result.violation.message,
    })
  }
  return result
}
