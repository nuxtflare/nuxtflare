export type NotificationChannel = "in-app" | "push" | "email"

export interface NotificationRecord {
  id: string
  userId: string
  tenantId?: string
  title: string
  body?: string
  icon?: string
  actionUrl?: string
  channels: NotificationChannel[]
  read: boolean
  readAt?: number
  createdAt: number
  metadata?: Record<string, any>
  /**
   * Enable or customize RFC 2369 / RFC 8058 List-Unsubscribe headers for this message. Set alse to
   * disable for transactional emails (e.g. OTP, password reset).
   */
  unsubscribe?: boolean | { url?: string; email?: string }
  /**
   * Whether to check the suppression list before sending. Set alse to bypass suppression checks for
   * critical security or transactional emails.
   *
   * @default true
   */
  suppression?: boolean
}

export interface PushSubscriptionKeys {
  p256dh: string
  auth: string
}

export interface PushSubscriptionRecord {
  endpoint: string
  keys: PushSubscriptionKeys
}

export interface SendNotificationRequest {
  userId: string
  title: string
  body?: string
  icon?: string
  actionUrl?: string
  channels?: NotificationChannel[]
  tenantId?: string
  metadata?: Record<string, any>
  emailOptions?: {
    subject?: string
    from?: string
    template?: string
  }
}

export interface NotificationsVapidOptions {
  publicKey: string
  privateKey: string
  subject?: string
}

export interface NotificationsOptions {
  /**
   * Cloudflare D1 table name for notifications.
   *
   * @default "notification"
   */
  tableName?: string

  /**
   * VAPID configuration for browser Web Push notifications. Can also be configured via
   * NUXT_VAPID_PUBLIC_KEY, NUXT_VAPID_PRIVATE_KEY, NUXT_VAPID_SUBJECT.
   */
  vapid?: NotificationsVapidOptions

  /**
   * Default notification channels when none specified.
   *
   * @default ["in-app"]
   */
  channels?: NotificationChannel[]
}
