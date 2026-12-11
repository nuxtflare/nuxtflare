declare const $fetch: any
declare const useAsyncData: any
declare const useRuntimeConfig: (event?: any) => any
declare const defineNuxtPlugin: any
declare const useRouter: any

declare global {
  const getAuthSession: (
    event: import("./index").CFEvent,
  ) => Promise<import("./auth").NuxtFlareSession | null>
  const setAuthSession: (
    event: import("./index").CFEvent,
    session: Partial<import("./auth").NuxtFlareSession> & Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<import("./auth").NuxtFlareSession>
  const replaceAuthSession: (
    event: import("./index").CFEvent,
    session: Partial<import("./auth").NuxtFlareSession> & Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<import("./auth").NuxtFlareSession>
  const clearAuthSession: (
    event: import("./index").CFEvent,
    config?: Record<string, unknown>,
  ) => Promise<boolean>
  const requireAuthSession: (
    event: import("./index").CFEvent,
    opts?: import("./auth").RequireAuthOptions | Record<string, unknown>,
  ) => Promise<import("./auth").NuxtFlareSession>
  const getUserSession: (
    event: import("./index").CFEvent,
  ) => Promise<import("./auth").NuxtFlareSession | null>
  const setUserSession: (
    event: import("./index").CFEvent,
    session: Partial<import("./auth").NuxtFlareSession> & Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<import("./auth").NuxtFlareSession>
  const replaceUserSession: (
    event: import("./index").CFEvent,
    session: Partial<import("./auth").NuxtFlareSession> & Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<import("./auth").NuxtFlareSession>
  const clearUserSession: (
    event: import("./index").CFEvent,
    config?: Record<string, unknown>,
  ) => Promise<boolean>
  const requireUserSession: (
    event: import("./index").CFEvent,
    opts?: import("./auth").RequireAuthOptions | Record<string, unknown>,
  ) => Promise<import("./auth").NuxtFlareSession>
}

declare module "#flare/auth/schema" {
  export const user: any
  export const users: any
  export const session: any
  export const sessions: any
  export const account: any
  export const accounts: any
  export const verification: any
  export const verifications: any
  export const twoFactor: any
  export const passkey: any
  export const authenticators: any
  export const organization: any
  export const organizations: any
  export const member: any
  export const members: any
  export const invitation: any
  export const invitations: any
  export const auditLog: any
  export const auditLogs: any
  export const audit_logs: any
  export type AuditLog = any
  export type NewAuditLog = any
}

declare module "@schema" {
  export * from "#flare/schema"
}

declare module "#flare/agents-registry" {
  const def: any
  export default def
}

declare module "#flare/queue-consumer" {
  const handler: any
  export default handler
}

declare module "#flare/email-inbound-handler" {
  const handler: any
  export default handler
}

declare module "#app" {
  export const useRuntimeConfig: any
  export const useAsyncData: any
  export const navigateTo: any
  export const defineNuxtRouteMiddleware: any
  export const createError: any
  export const $fetch: any
}

declare module "#imports" {
  export const useAuth: any
  export const useSession: any
  export const authClient: any
  export const useUserSession: any
  export const getAuthSession: any
  export const setAuthSession: any
  export const replaceAuthSession: any
  export const clearAuthSession: any
  export const requireAuthSession: any
  export const getUserSession: any
  export const setUserSession: any
  export const replaceUserSession: any
  export const clearUserSession: any
  export const requireUserSession: any
  export const beginOAuthState: any
  export const consumeOAuthState: any
  export const upsertOAuthUser: any
  export const defineAuthGate: any
  export const useChat: any
  export const useAgentChat: any
  export const useAIStream: any
  export const useVectorSearch: any
}
