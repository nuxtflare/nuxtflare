/** Converts a string to a URL-safe lowercase slug. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/** Escapes HTML special characters. */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;")
}

/** Sanitizes a URL to prevent javascript: or data: injection. */
export function sanitizeUrl(url: string): string {
  if (!url || typeof url !== "string") return "#"
  const trimmed = url.trim()
  if (/^(?:(?:https?|mailto|tel):|\/)/i.test(trimmed)) {
    return trimmed
  }
  return "#"
}

/**
 * Validates a redirect URL to ensure it is a safe local/relative path, preventing open redirect
 * phishing attacks (e.g. `//evil.com`, `https://evil.com`, `/\evil.com`, `/%2f%2fevil.com`).
 */
export function safeRedirect(url: unknown, fallback = "/"): string {
  if (typeof url !== "string") return fallback
  const trimmed = url.trim()
  if (!trimmed) return fallback

  // Disallow carriage return, line feed, or null byte injection
  if (/[\r\n\0]/.test(trimmed)) return fallback

  // Must start with single slash, cannot start with //, and cannot contain backslashes
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback
  }

  // Check URL-decoded form to prevent encoded bypasses like /%2f, /%5c, or encoded control chars
  try {
    const decoded = decodeURIComponent(trimmed)
    if (
      !decoded.startsWith("/") ||
      decoded.startsWith("//") ||
      decoded.includes("\\") ||
      /[\r\n\0]/.test(decoded)
    ) {
      return fallback
    }
  } catch {
    // Malformed URI encoding
    return fallback
  }

  return trimmed
}
