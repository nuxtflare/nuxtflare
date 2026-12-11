export type { RateLimitConfig } from "./ratelimit"
export type { EmailInboundOptions, EmailOptions } from "./email"

export interface AuthRedirectConfig {
  /**
   * Route to redirect after successful login.
   *
   * @default "/dashboard"
   */
  success?: string

  /**
   * Route to redirect after logout.
   *
   * @default "/login"
   */
  logout?: string

  /**
   * Route to redirect when an unauthenticated user accesses a protected route.
   *
   * @default "/login"
   */
  login?: string
}

export interface AuthSessionConfig {
  /**
   * Session storage backend: sealed cookie or Cloudflare KV.
   *
   * @default "cookie"
   */
  backend?: "cookie" | "kv"

  /**
   * Session expiration maxAge in seconds.
   *
   * @default 604800 (7 days)
   */
  maxAge?: number

  /**
   * Maximum concurrent sessions per user before LRU eviction.
   *
   * @default 5
   */
  maxSessionsPerUser?: number

  /**
   * Throttled device tracking in D1.
   *
   * @default false
   */
  trackDevice?: boolean
}

export interface AuthPasswordlessOtpConfig {
  /** Enable 6-digit OTP codes */
  enabled?: boolean
  /** Code TTL in seconds @default 300 */
  ttl?: number
  /** Delivery channels @default ["email"] */
  channels?: Array<"email" | "sms" | "whatsapp" | "telegram">
}

export interface AuthPasswordlessMagicLinkConfig {
  /** Enable email magic login links */
  enabled?: boolean
  /** Link TTL in seconds @default 900 */
  ttl?: number
}

export interface AuthPasswordlessConfig {
  otp?: boolean | AuthPasswordlessOtpConfig
  magicLink?: boolean | AuthPasswordlessMagicLinkConfig
}

export interface AuthOptions {
  /** Route protection rules mapping path patterns to required role/permissions or boolean. */
  rules?: Record<string, any>

  /**
   * Base route prefix for auto-injected auth endpoints.
   *
   * @default "/api/auth"
   */
  prefix?: string

  /**
   * Enabled OAuth providers (e.g. ['github', 'google', 'discord']). Auto-uses
   * `NUXT_OAUTH_<PROVIDER>_CLIENT_ID` and `_CLIENT_SECRET`.
   */
  providers?: string[]

  /**
   * Automatic account linking for accounts sharing the same verified email address. Enforces
   * dual-verified email check.
   *
   * @default true
   */
  linkAccounts?: boolean

  /** Redirect paths for auth flows. */
  redirect?: AuthRedirectConfig

  /** Session storage configuration. */
  session?: AuthSessionConfig

  /** Passwordless authentication (OTP / Magic Links). */
  passwordless?: AuthPasswordlessConfig

  /**
   * Enable Two-Factor Authentication (TOTP Authenticator Apps).
   *
   * @default false
   */
  twoFactor?: boolean

  /**
   * Enable Multi-tenant Organizations & Teams.
   *
   * @default false
   */
  organizations?: boolean

  /**
   * Enable Admin Impersonation.
   *
   * @default false
   */
  impersonation?: boolean

  /**
   * Enable WebAuthn / Passkeys.
   *
   * @default false
   */
  webauthn?: boolean

  /**
   * Alias for `webauthn`. Enable WebAuthn / Passkeys.
   *
   * @default false
   */
  webAuthn?: boolean

  /**
   * Enable Personal Access Tokens (CLI keys).
   *
   * @default false
   */
  apiTokens?: boolean

  /** Enterprise: Cloudflare Turnstile bot and abuse protection. */
  turnstile?: boolean | AuthTurnstileConfig

  /** Enterprise: Mandatory Multi-Factor Authentication enforcement policies. */
  mfa?: AuthMfaConfig

  /**
   * Enterprise: SAML 2.0 & Enterprise OIDC Single Sign-On (SSO).
   *
   * @default false
   */
  sso?: boolean | AuthSSOConfig

  /** Enterprise / GDPR: Self-serve account deletion settings. */
  accountDeletion?: boolean | AuthAccountDeletionConfig

  /** Enterprise: Cloudflare Access / Zero Trust JWT verification settings. */
  cloudflareAccess?: AuthCloudflareAccessConfig
}

export interface AuthCloudflareAccessConfig {
  /** Zero Trust team domain (e.g. `"myteam"` or `"https://myteam.cloudflareaccess.com"`). */
  teamDomain?: string
  /** Cloudflare Access Application Audience (AUD) tag(s). */
  aud?: string | string[]
  /** Optional allowlist of email addresses. */
  allowedEmails?: string[]
  /** Optional allowlist of email domains. */
  allowedDomains?: string[]
  /** Allowed clock skew in seconds (default: `30`). */
  clockSkewSeconds?: number
}

export interface AuthTurnstileConfig {
  /** Turnstile secret key (or set NUXT_TURNSTILE_SECRET_KEY). */
  secretKey?: string
  /** Turnstile public site key. */
  siteKey?: string
  /** Automatic protection toggles for auth operations. */
  protect?: {
    login?: boolean
    register?: boolean
    otp?: boolean
    magicLink?: boolean
    accountDelete?: boolean
  }
}

export interface AuthMfaConfig {
  /**
   * Policy for MFA enforcement:
   *
   * - False / undefined: Optional MFA
   * - True: Enforced for all authenticated users
   * - "org": Enforced if user's current organization has mfaRequired set
   * - "role": Enforced if user's role is in roles
   */
  enforce?: boolean | "org" | "role"
  /** Roles that require MFA when enforce === "role" (default: ['admin', 'owner']) */
  roles?: string[]
  /** Redirect path when MFA is required but unverified (default: "/auth/2fa/verify") */
  redirect?: string
}

export interface AuthSSOConfig {
  /** Enable Enterprise SSO endpoints & database tables. */
  enabled?: boolean
  /** Default organization role for new users created via SSO (default: "member"). */
  defaultRole?: string
  /** Allow automated self-registration for matching SSO domains (default: true). */
  allowSelfRegistration?: boolean
}

export interface AuthAccountDeletionConfig {
  /** Allow users to delete their account self-serve (default: true). */
  enabled?: boolean
  /** Require Cloudflare Turnstile verification token before deleting (default: false). */
  requireTurnstile?: boolean
  /** Require explicit confirmation phrase (e.g. "DELETE") (default: false). */
  requireConfirmationPhrase?: boolean
  /** Confirmation phrase string (default: "DELETE"). */
  confirmationPhrase?: string
  /** Allow cascade deleting owned organizations if user is sole owner (default: false). */
  allowOrgCascade?: boolean
}

export interface NuxtFlareSSOConnection {
  id: string
  organizationId?: string | null
  providerType: "saml" | "oidc"
  name: string
  domain?: string | null
  clientId?: string | null
  clientSecret?: string | null
  issuer?: string | null
  ssoUrl: string
  tokenUrl?: string | null
  userinfoUrl?: string | null
  cert?: string | null
  enabled: boolean
  createdAt: number
  updatedAt: number
}

export interface DeleteAccountOptions {
  confirm?: boolean
  phrase?: string
  turnstileToken?: string
  cascadeOrg?: boolean
}
