import {
  addImports,
  addServerImports,
  addComponent,
  addServerHandler,
  addRouteMiddleware,
} from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"
import { defu } from "defu"

import type { FlareOptions } from "../types"

export async function setupAuth(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (options.auth) {
    const authSecret =
      process.env.NUXT_SESSION_PASSWORD ||
      process.env.NUXT_APP_SECRET ||
      (nuxt.options.runtimeConfig as any)?.session?.password ||
      (nuxt.options.runtimeConfig as any)?.appSecret ||
      (typeof options.auth === "object"
        ? (options.auth as any)?.appSecret || (options.auth as any)?.session?.secret
        : undefined)

    if (!authSecret || authSecret.length < 32) {
      if (!nuxt.options.dev) {
        logger.warn(
          "[flare] NUXT_SESSION_PASSWORD / NUXT_APP_SECRET is missing or less than 32 characters. " +
            "Set a secure 32+ character random string for production session encryption (e.g. openssl rand -base64 32).",
        )
      }
    }

    const authOptions = typeof options.auth === "object" ? (options.auth as any) : {}
    const webAuthnEnabled = Boolean(
      authOptions.webauthn || authOptions.webAuthn || (nuxt.options as any).auth?.webAuthn,
    )

    if (webAuthnEnabled) {
      ;(nuxt.options as any).auth = defu((nuxt.options as any).auth || {}, { webAuthn: true })
    }

    // NuxtFlare Auth runs edge-native without nuxt-auth-utils
  }

  // 18a. Auth composables always available (safe no-op when auth is disabled)
  //      Allows sites to call useUserSession() unconditionally in components.
  addImports([
    {
      name: "useEventStream",
      from: resolver.resolve("./runtime/app/composables/sse"),
    },
    {
      name: "useUserSession",
      from: resolver.resolve("./runtime/app/composables/auth"),
    },
    {
      name: "useAuth",
      from: resolver.resolve("./runtime/app/composables/auth"),
    },
    {
      name: "usePermissions",
      from: resolver.resolve("./runtime/app/composables/rbac"),
    },
    {
      name: "useCan",
      from: resolver.resolve("./runtime/app/composables/rbac"),
    },
  ])

  // 18. Cloudflare Edge Auth Integration (NuxtFlare Auth + D1)
  if (options.auth) {
    const authConfig = (typeof options.auth === "object" ? options.auth : {}) as any
    const authPrefix = authConfig.prefix || "/api/auth"

    // Declarative route rules from nuxt.options.routeRules
    const authRules: Record<string, any> = {}
    for (const [pattern, rule] of Object.entries(
      (nuxt.options.routeRules as Record<string, any>) || {},
    )) {
      if (rule?.auth) {
        authRules[pattern] = rule.auth
      }
    }

    // Store in runtimeConfig
    const authRuntimeConfig = (nuxt.options.runtimeConfig =
      nuxt.options.runtimeConfig || {}) as Record<string, any>
    authRuntimeConfig.flare = authRuntimeConfig.flare || {}
    authRuntimeConfig.flare.auth = {
      ...authConfig,
      prefix: authPrefix,
      rules: authRules,
    }

    const publicConfig = (authRuntimeConfig.public = authRuntimeConfig.public || {}) as Record<
      string,
      any
    >
    publicConfig.flare = publicConfig.flare || {}
    publicConfig.flare.auth = {
      prefix: authPrefix,
      redirect: authConfig.redirect,
      rules: authRules,
      mfa: authConfig.mfa,
      turnstile:
        typeof authConfig.turnstile === "object"
          ? { siteKey: authConfig.turnstile.siteKey }
          : undefined,
    }

    // Edge route protection server middleware
    addServerHandler({
      handler: resolver.resolve("./runtime/server/middleware/auth"),
      middleware: true,
      route: "/**",
    })

    // Client navigation route middleware
    addRouteMiddleware({
      name: "flare-auth",
      path: resolver.resolve("./runtime/app/middleware/auth.global"),
      global: true,
    })

    // Auto-import auth-specific composables (useUserSession/useAuth/useSession/authClient already registered unconditionally above)
    addImports([
      {
        name: "useOrganization",
        from: resolver.resolve("./runtime/app/composables/organization"),
      },
      {
        name: "useImpersonation",
        from: resolver.resolve("./runtime/app/composables/impersonation"),
      },
      {
        name: "useApiTokens",
        from: resolver.resolve("./runtime/app/composables/api-tokens"),
      },
      {
        name: "usePasswordless",
        from: resolver.resolve("./runtime/app/composables/passwordless"),
      },
      {
        name: "useTwoFactor",
        from: resolver.resolve("./runtime/app/composables/two-factor"),
      },
      {
        name: "usePasskey",
        from: resolver.resolve("./runtime/app/composables/passkey"),
      },
      {
        name: "useTurnstile",
        from: resolver.resolve("./runtime/app/composables/turnstile"),
      },
    ])

    // Auto-import server utils
    addServerImports([
      {
        name: "defineServerAuth",
        from: resolver.resolve("./runtime/server/utils/auth"),
      },
      {
        name: "handleOAuthSuccess",
        from: resolver.resolve("./runtime/server/utils/auth"),
      },
      {
        name: "resolveUserRole",
        from: resolver.resolve("./runtime/server/utils/auth"),
      },
      {
        name: "getRoleFromEnv",
        from: resolver.resolve("./runtime/server/utils/auth"),
      },
      {
        name: "beginOAuthState",
        from: resolver.resolve("./runtime/server/utils/auth/oauth-state"),
      },
      {
        name: "consumeOAuthState",
        from: resolver.resolve("./runtime/server/utils/auth/oauth-state"),
      },
      {
        name: "upsertOAuthUser",
        from: resolver.resolve("./runtime/server/utils/auth/oauth-state"),
      },
      {
        name: "defineAuthGate",
        from: resolver.resolve("./runtime/server/utils/auth/auth-gate"),
      },
      // Audit log utilities
      {
        name: "logAuditEvent",
        from: resolver.resolve("./runtime/server/utils/audit"),
      },
      {
        name: "queryAuditLogs",
        from: resolver.resolve("./runtime/server/utils/audit"),
      },
      // Phase 3: Session management utilities
      {
        name: "getAuthSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "setAuthSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "clearAuthSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "requireAuthSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "createDeviceSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "listDeviceSessions",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "revokeDeviceSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "revokeAllDeviceSessions",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "revokeOtherDeviceSessions",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "touchDeviceSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "verifyKVSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      // Phase 4: Passwordless utilities
      {
        name: "sendOtpCode",
        from: resolver.resolve("./runtime/server/utils/auth/passwordless"),
      },
      {
        name: "verifyOtpCode",
        from: resolver.resolve("./runtime/server/utils/auth/passwordless"),
      },
      {
        name: "sendMagicLink",
        from: resolver.resolve("./runtime/server/utils/auth/passwordless"),
      },
      {
        name: "verifyMagicLinkToken",
        from: resolver.resolve("./runtime/server/utils/auth/passwordless"),
      },
      // Phase 4: Two-Factor (TOTP) utilities
      {
        name: "generateBase32Secret",
        from: resolver.resolve("./runtime/server/utils/auth/totp"),
      },
      {
        name: "generateTotpCode",
        from: resolver.resolve("./runtime/server/utils/auth/totp"),
      },
      {
        name: "verifyTotpCode",
        from: resolver.resolve("./runtime/server/utils/auth/totp"),
      },
      {
        name: "encryptTotpSecret",
        from: resolver.resolve("./runtime/server/utils/auth/totp"),
      },
      {
        name: "decryptTotpSecret",
        from: resolver.resolve("./runtime/server/utils/auth/totp"),
      },
      {
        name: "generateBackupCodes",
        from: resolver.resolve("./runtime/server/utils/auth/totp"),
      },
      {
        name: "buildOtpAuthUrl",
        from: resolver.resolve("./runtime/server/utils/auth/totp"),
      },
      {
        name: "generateTotpUrl",
        from: resolver.resolve("./runtime/server/utils/auth/totp"),
      },
      // Cloudflare Access / Zero Trust JWT verification
      {
        name: "verifyCloudflareAccessJwt",
        from: resolver.resolve("./runtime/server/utils/auth/cloudflare-access"),
      },
      {
        name: "getCloudflareAccessClaims",
        from: resolver.resolve("./runtime/server/utils/auth/cloudflare-access"),
      },
      {
        name: "requireCloudflareAccess",
        from: resolver.resolve("./runtime/server/utils/auth/cloudflare-access"),
      },
      // Phase 5: Organization utilities
      {
        name: "createOrganization",
        from: resolver.resolve("./runtime/server/utils/auth/organization"),
      },
      {
        name: "listUserOrganizations",
        from: resolver.resolve("./runtime/server/utils/auth/organization"),
      },
      {
        name: "switchActiveOrganization",
        from: resolver.resolve("./runtime/server/utils/auth/organization"),
      },
      {
        name: "inviteOrganizationMember",
        from: resolver.resolve("./runtime/server/utils/auth/organization"),
      },
      {
        name: "removeOrganizationMember",
        from: resolver.resolve("./runtime/server/utils/auth/organization"),
      },
      {
        name: "acceptOrganizationInvitation",
        from: resolver.resolve("./runtime/server/utils/auth/organization"),
      },
      {
        name: "listOrganizationMembers",
        from: resolver.resolve("./runtime/server/utils/auth/organization"),
      },
      // Phase 6: Impersonation & PAT utilities
      {
        name: "startImpersonation",
        from: resolver.resolve("./runtime/server/utils/auth/impersonation"),
      },
      {
        name: "stopImpersonation",
        from: resolver.resolve("./runtime/server/utils/auth/impersonation"),
      },
      {
        name: "createApiToken",
        from: resolver.resolve("./runtime/server/utils/auth/impersonation"),
      },
      {
        name: "listApiTokens",
        from: resolver.resolve("./runtime/server/utils/auth/impersonation"),
      },
      {
        name: "revokeApiToken",
        from: resolver.resolve("./runtime/server/utils/auth/impersonation"),
      },
      // Enterprise Auth utilities
      {
        name: "deleteUserAccount",
        from: resolver.resolve("./runtime/server/utils/auth"),
      },
      {
        name: "resolveMfaStatus",
        from: resolver.resolve("./runtime/server/utils/auth"),
      },
      {
        name: "verifyTurnstileToken",
        from: resolver.resolve("./runtime/server/utils/turnstile"),
      },
      {
        name: "requireTurnstile",
        from: resolver.resolve("./runtime/server/utils/turnstile"),
      },
      {
        name: "buildSAMLAuthnRequestUrl",
        from: resolver.resolve("./runtime/server/utils/auth/sso"),
      },
      {
        name: "parseSAMLResponse",
        from: resolver.resolve("./runtime/server/utils/auth/sso"),
      },
      {
        name: "buildOIDCAuthUrl",
        from: resolver.resolve("./runtime/server/utils/auth/sso"),
      },
      {
        name: "exchangeOIDCCode",
        from: resolver.resolve("./runtime/server/utils/auth/sso"),
      },
      {
        name: "verifyApiToken",
        from: resolver.resolve("./runtime/server/utils/auth/impersonation"),
      },
      {
        name: "requireApiToken",
        from: resolver.resolve("./runtime/server/utils/auth/impersonation"),
      },
      {
        name: "hasApiTokenScope",
        from: resolver.resolve("./runtime/server/utils/auth/impersonation"),
      },
      // Unified server auth helpers (PAT + Session)
      {
        name: "requireAuth",
        from: resolver.resolve("./runtime/server/utils/context"),
      },
      {
        name: "getAuthContext",
        from: resolver.resolve("./runtime/server/utils/context"),
      },
      {
        name: "getNuxtFlareSession",
        from: resolver.resolve("./runtime/server/utils/context"),
      },
      // Nuxt Auth Utils backwards-compatible session aliases
      {
        name: "getUserSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "setUserSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "clearUserSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "requireUserSession",
        from: resolver.resolve("./runtime/server/utils/auth/session"),
      },
      {
        name: "defineOAuthGoogleEventHandler",
        from: resolver.resolve("./runtime/server/utils/auth/oauth"),
      },
      {
        name: "requirePermission",
        from: resolver.resolve("./runtime/server/utils/auth/rbac"),
      },
      {
        name: "hasPermission",
        from: resolver.resolve("./runtime/server/utils/auth/rbac"),
      },
      {
        name: "resolveUserPermissions",
        from: resolver.resolve("./runtime/server/utils/auth/rbac"),
      },
    ])

    // Auto-import headless helpers: <FlareSignedIn>, <FlareSignedOut>, <FlareAuthState>
    addComponent({
      name: "FlareAuthState",
      filePath: resolver.resolve("./runtime/app/components/AuthState.vue"),
    })
    addComponent({
      name: "FlareSignedIn",
      filePath: resolver.resolve("./runtime/app/components/SignedIn"),
    })
    addComponent({
      name: "FlareSignedOut",
      filePath: resolver.resolve("./runtime/app/components/SignedOut"),
    })
  }
}
