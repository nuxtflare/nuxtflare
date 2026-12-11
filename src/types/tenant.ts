export type DomainStatus = "pending" | "active" | "error" | "deleting"
export type DomainSslStatus = "initializing" | "pending_validation" | "active" | "expired"
export type DomainProviderType = "cloudflare" | "custom"

export interface DomainVerificationRecord {
  type: "cname" | "txt"
  name: string
  value: string
  target?: string
}

export interface CustomDomainRecord {
  id: string
  tenantId: string
  domain: string
  status: DomainStatus
  sslStatus: DomainSslStatus
  verificationRecords?: DomainVerificationRecord[]
  cnameTarget?: string
  cloudflareHostnameId?: string
  errorMessage?: string
  createdAt: number
  updatedAt: number
}

export interface TenantRecord {
  id: string
  slug: string
  name: string
  plan?: string
  organizationId?: string
  customDomain?: string
  logoUrl?: string
  metadata?: Record<string, any>
  createdAt: number
  updatedAt: number
}

export interface MultitenantOptions {
  /**
   * Root / apex domain(s) for subdomain matching (e.g. "nuxtflare.dev" or ["nuxtflare.dev",
   * "nuxtflare.dev"]). Requests matching `<tenant>.<rootDomain>` will automatically resolve to that
   * tenant slug.
   */
  rootDomains?: string | string[]

  /**
   * Enable Custom Domains with automated SSL and DNS verification via Cloudflare for SaaS.
   *
   * @default true
   */
  customDomains?: boolean

  /**
   * Domain provider for custom hostnames and SSL certificate provisioning. Currently supports
   * "cloudflare" (Cloudflare for SaaS Custom Hostnames API), with extensible architecture for other
   * providers.
   *
   * @default "cloudflare"
   */
  provider?: DomainProviderType

  /**
   * Cloudflare Zone ID for Custom Hostnames API. Falls back to `CLOUDFLARE_ZONE_ID` environment
   * variable.
   */
  zoneId?: string

  /**
   * Cloudflare API token with SSL and Custom Hostnames permissions. Falls back to
   * `CLOUDFLARE_API_TOKEN` environment variable.
   */
  apiToken?: string

  /** CNAME fallback target that custom domains must point to (e.g. "cname.myapp.com"). */
  cnameTarget?: string

  /**
   * Reserved tenant slugs that cannot be registered or resolved as subdomains.
   *
   * @default ["admin", "api", "app", "auth", "dashboard", "mail", "static", "studio", "www"]
   */
  reservedSlugs?: string[]

  /**
   * Header name to check for tenant ID / slug override (useful for API and local dev testing).
   *
   * @default "x-tenant-id"
   */
  headerName?: string

  /**
   * Whether to allow header-based tenant override (`x-tenant-id`) in production. When `false`
   * (default), header override is strictly disabled in production to prevent untrusted clients from
   * spoofing tenant context.
   *
   * @default false
   */
  allowHeaderOverrideInProduction?: boolean

  /**
   * Base API path for tenant domain endpoints.
   *
   * @default "/api/tenants"
   */
  path?: string

  /**
   * KV binding name used for high-speed edge domain-to-tenant lookup cache.
   *
   * @default "KV"
   */
  kvBinding?: string
}
