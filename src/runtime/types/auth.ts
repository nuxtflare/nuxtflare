export type NuxtFlareRole = "super" | "admin" | "moderator" | "developer" | "user"

export interface ResolveUserRoleResult {
  /** Whether the user already exists in the database */
  exists: boolean
  /** The suggested role derived from FLARE_*_EMAILS env vars (defaults to 'user') */
  suggestedRole: NuxtFlareRole
  /** The user's current role in the database, if they exist */
  currentRole?: string | null
  /** The user record from the database, if found */
  user?: Record<string, unknown> | null
}

export interface NuxtFlareUser {
  id: string
  email: string
  name?: string | null
  avatarUrl?: string | null
  emailVerified?: boolean
  role?: NuxtFlareRole | string
  [key: string]: unknown
}

export interface NuxtFlareOrganization {
  id: string
  name: string
  slug: string
  logoUrl?: string | null
  createdAt: number
}

export interface NuxtFlareMember {
  id: string
  organizationId: string
  userId: string
  role: "owner" | "admin" | "member" | string
  createdAt: number
  user?: NuxtFlareUser
}

export interface NuxtFlareInvitation {
  id: string
  organizationId: string
  email: string
  role: string
  tokenHash: string
  expiresAt: number
  createdAt: number
}

export interface NuxtFlareApiToken {
  id: string
  name: string
  scopes: string[]
  lastUsedAt?: number | null
  expiresAt?: number | null
  createdAt: number
}

export interface NuxtFlareSession {
  user: NuxtFlareUser
  provider?: string
  loggedInAt?: number
  /** Device session ID registered in D1 `session` table (Phase 3) */
  sessionId?: string
  /** Active organization (Phase 5) */
  currentOrganizationId?: string | null
  currentOrganization?: NuxtFlareOrganization | null
  currentRole?: string | null
  /** Impersonation context (Phase 6) */
  impersonator?: NuxtFlareUser | null
  /** Tenant this session was issued on — prevents cross-tenant session reuse */
  tenantId?: string | null
  /** Multi-Factor Authentication enforcement status */
  mfaRequired?: boolean
  mfaVerified?: boolean
  /** Enterprise SSO connection ID if authenticated via SAML or OIDC */
  ssoConnectionId?: string
  [key: string]: unknown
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

export interface NuxtFlareDeviceSession {
  id: string
  clientType: string
  userAgent: string | null
  ipAddress: string | null
  lastActive: number
  expiresAt: number
  isCurrent: boolean
}

export interface NuxtFlareAuthContext {
  user: NuxtFlareUser
  session: NuxtFlareSession | null
  organization: NuxtFlareOrganization | null
  role: string | null
  isImpersonating: boolean
  impersonator: NuxtFlareUser | null
  token: { id: string; scopes: string[] } | null
  isAdmin: boolean
  hasScope: (scope: string) => boolean
}

export interface RequireAuthOptions {
  role?: string | string[]
  organization?: boolean
  scope?: string | string[]
}

export interface CloudflareAccessClaims {
  aud: string[] | string
  iss: string
  sub?: string
  email?: string
  iat?: number
  exp?: number
  nbf?: number
  type?: string
  identity_nonce?: string
  country?: string
  custom?: Record<string, unknown>
  [key: string]: unknown
}

export interface CloudflareAccessVerifyOptions {
  /** Cloudflare Zero Trust team domain (e.g. `"myteam"` or `"https://myteam.cloudflareaccess.com"`). */
  teamDomain: string
  /** Cloudflare Access Application Audience (AUD) tag(s). */
  aud: string | string[]
  /** Optional allowlist of email addresses. */
  allowedEmails?: string[]
  /** Optional allowlist of email domains (e.g. `["acme.com"]`). */
  allowedDomains?: string[]
  /** Allowed clock skew in seconds (default: `30`). */
  clockSkewSeconds?: number
}

export type AuthRouteRule =
  | boolean
  | {
      role?: string | string[]
      organization?: boolean
      redirect?: string
    }

declare module "nitro/types" {
  interface NitroRuntimeHooks {
    "flare:auth:oauth:success": (ctx: {
      event: unknown
      provider: string
      user: NuxtFlareUser & { isNew: boolean }
      tokens: unknown
    }) => void | Promise<void>
    "flare:auth:session:create": (ctx: {
      event: unknown
      user: NuxtFlareUser
      session: NuxtFlareSession
    }) => void | Promise<void>
    "flare:auth:otp:send": (ctx: {
      email: string
      code: string
      type?: "otp" | "magic-link"
    }) => void | Promise<void>
    "flare:auth:magic-link:send": (ctx: { email: string; url: string }) => void | Promise<void>
    "flare:auth:organization:invite": (ctx: {
      organization: NuxtFlareOrganization
      invitation: NuxtFlareInvitation
      inviteUrl: string
    }) => void | Promise<void>
    "flare:auth:organization:create": (ctx: {
      organization: NuxtFlareOrganization
      owner: NuxtFlareUser
    }) => void | Promise<void>
  }
}
