/**
 * Shared utilities for RSS 2.0 and Atom 1.0 feed generation. Edge-native — no external packages,
 * runs on Cloudflare Workers.
 */

export interface FeedEntry {
  id: string
  title: string
  link: string
  description: string
  pubDate: string // RFC 822
  updated: string // ISO 8601
  author?: string
  categories?: string[]
  guid: string
}

/** Escape XML special characters */
export function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

/** Format a timestamp (ms or ISO string) as RFC 822 for RSS pubDate */
export function formatRFC822(ts: string | number | null | undefined): string {
  try {
    const d = ts ? new Date(ts) : new Date()
    return isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString()
  } catch {
    return new Date().toUTCString()
  }
}

/** Format a timestamp as ISO 8601 for Atom <updated> */
export function formatISO8601(ts: string | number | null | undefined): string {
  try {
    const d = ts ? new Date(ts) : new Date()
    return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString()
  } catch {
    return new Date().toISOString()
  }
}

/** Build RSS 2.0 XML string */
export function buildRSSXml(
  entries: FeedEntry[],
  channel: {
    title: string
    link: string
    description: string
    ttl?: number
    imageUrl?: string
    language?: string
  },
): string {
  const items = entries
    .map((e) => {
      let item = `    <item>\n`
      item += `      <title>${escapeXml(e.title)}</title>\n`
      item += `      <link>${escapeXml(e.link)}</link>\n`
      item += `      <guid isPermaLink="true">${escapeXml(e.guid)}</guid>\n`
      if (e.description) item += `      <description>${escapeXml(e.description)}</description>\n`
      item += `      <pubDate>${e.pubDate}</pubDate>\n`
      if (e.author) item += `      <author>${escapeXml(e.author)}</author>\n`
      if (e.categories?.length) {
        for (const cat of e.categories) {
          item += `      <category>${escapeXml(cat)}</category>\n`
        }
      }
      item += `    </item>`
      return item
    })
    .join("\n")

  let ch = `  <channel>\n`
  ch += `    <title>${escapeXml(channel.title)}</title>\n`
  ch += `    <link>${escapeXml(channel.link)}</link>\n`
  ch += `    <description>${escapeXml(channel.description)}</description>\n`
  ch += `    <language>${channel.language || "en"}</language>\n`
  ch += `    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>\n`
  ch += `    <generator>NuxtFlare</generator>\n`
  if (channel.ttl) ch += `    <ttl>${channel.ttl}</ttl>\n`
  if (channel.imageUrl) {
    ch += `    <image>\n`
    ch += `      <url>${escapeXml(channel.imageUrl)}</url>\n`
    ch += `      <title>${escapeXml(channel.title)}</title>\n`
    ch += `      <link>${escapeXml(channel.link)}</link>\n`
    ch += `    </image>\n`
  }
  if (items) ch += items + "\n"
  ch += `  </channel>`

  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n${ch}\n</rss>\n`
}

/** Build Atom 1.0 XML string */
export function buildAtomXml(
  entries: FeedEntry[],
  feed: {
    title: string
    id: string
    link: string
    updated: string
    description?: string
    author?: string
    language?: string
  },
): string {
  const atomEntries = entries
    .map((e) => {
      let entry = `  <entry>\n`
      entry += `    <id>${escapeXml(e.guid)}</id>\n`
      entry += `    <title>${escapeXml(e.title)}</title>\n`
      entry += `    <link rel="alternate" href="${escapeXml(e.link)}"/>\n`
      entry += `    <updated>${e.updated}</updated>\n`
      entry += `    <published>${e.updated}</published>\n`
      if (e.description) entry += `    <summary>${escapeXml(e.description)}</summary>\n`
      if (e.author) {
        entry += `    <author><name>${escapeXml(e.author)}</name></author>\n`
      }
      if (e.categories?.length) {
        for (const cat of e.categories) {
          entry += `    <category term="${escapeXml(cat)}"/>\n`
        }
      }
      entry += `  </entry>`
      return entry
    })
    .join("\n")

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`
  xml += `<feed xmlns="http://www.w3.org/2005/Atom"${feed.language ? ` xml:lang="${feed.language}"` : ""}>\n`
  xml += `  <id>${escapeXml(feed.id)}</id>\n`
  xml += `  <title>${escapeXml(feed.title)}</title>\n`
  xml += `  <link rel="alternate" href="${escapeXml(feed.link)}"/>\n`
  xml += `  <link rel="self" href="${escapeXml(feed.id)}"/>\n`
  xml += `  <updated>${feed.updated}</updated>\n`
  xml += `  <generator>NuxtFlare</generator>\n`
  if (feed.description) xml += `  <subtitle>${escapeXml(feed.description)}</subtitle>\n`
  if (feed.author) xml += `  <author><name>${escapeXml(feed.author)}</name></author>\n`
  if (atomEntries) xml += atomEntries + "\n"
  xml += `</feed>\n`

  return xml
}
