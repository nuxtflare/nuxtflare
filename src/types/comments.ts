/**
 * Moderation configuration for the NuxtFlare Comments system. Controls adult content filtering,
 * link limits, and keyword blocks.
 */
export interface CommentsModerationConfig {
  /**
   * Action to take when a comment violates moderation rules.
   *
   * - `"reject"` (default): Immediately throws HTTP 400 Bad Request.
   * - `"quarantine"`: Accepts the submission but marks its status as `"spam"` and records moderation
   *   violation details in metadata so moderators can review it.
   *
   * @default "reject"
   */
  action?: "reject" | "quarantine"

  /**
   * Block links to adult websites and domains with adult TLDs. Uses an O(1) hash-set lookup and
   * adult TLD regex; zero performance cost.
   *
   * @default true
   */
  blockAdultContent?: boolean

  /**
   * Maximum number of URLs a single comment may contain. Set to `0` to disallow all links.
   *
   * @default 2
   */
  maxLinks?: number

  /**
   * Additional apex domains to block (e.g. `["myspamsite.com"]`). Each entry is matched against the
   * extracted root domain of every link.
   */
  blockedDomains?: string[]

  /**
   * Substrings that, if found in comment text, cause a moderation violation. Case-insensitive.
   * Applies after obfuscation normalization.
   */
  blockedKeywords?: string[]

  /**
   * Time window in milliseconds to detect identical duplicate comments on the same target. If a
   * duplicate is detected within this window from the same author/IP:
   *
   * - With action "reject": throws HTTP 400.
   * - With action "quarantine": stores comment with status "spam". Set to 0 to disable duplicate
   *   detection.
   *
   * @default 300000 (5 minutes)
   */
  duplicateWindowMs?: number
}

/** Configuration options for the NuxtFlare Comments system */
export interface CommentsOptions {
  /**
   * Require authenticated session to submit comments. When false (default), anonymous/public users
   * can post comments.
   *
   * @default false
   */
  requireAuth?: boolean

  /**
   * Default moderation status for new comments.
   *
   * @default "pending"
   */
  defaultStatus?: "pending" | "approved"

  /**
   * Automatically approve comments from authenticated users.
   *
   * @default false
   */
  autoApproveAuth?: boolean

  /**
   * Maximum reply nesting depth for threaded discussions.
   *
   * @default 3
   */
  threadDepth?: number

  /**
   * Maximum length in characters for a comment body.
   *
   * @default 5000
   */
  maxLength?: number

  /**
   * Rate limiting rules for submitting comments.
   *
   * @default { max: 5, window: "1m" }
   */
  rateLimit?: {
    max?: number
    window?: string
  }

  /**
   * Enable Cloudflare Turnstile bot verification on comment submission.
   *
   * @default false
   */
  turnstile?: boolean

  /**
   * Allowed reaction identifiers on comments, or boolean to enable default reactions (like, heart,
   * fire).
   *
   * @default true
   */
  reactions?: boolean | string[]

  /**
   * Enable community reporting and configure automatic hide thresholds.
   *
   * @default true
   */
  reporting?: boolean | { autoHideThreshold?: number }

  /**
   * User roles permitted to moderate comments (change status, delete any comment).
   *
   * @default ["admin", "super", "moderator"]
   */
  roles?: string[]

  /**
   * Content moderation: adult-site blocking, link count limits, and keyword filtering. When
   * omitted, adult content filtering is enabled with up to 2 links allowed.
   */
  moderation?: CommentsModerationConfig

  /**
   * Custom HTTP API route prefix for the comments endpoints.
   *
   * @default "/api/comments"
   */
  prefix?: string
}
