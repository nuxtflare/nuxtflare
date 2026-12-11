import { addServerImports, addImports, addNitroPlugin } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, CommentsOptions } from "../types"

export async function setupComments(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  // ══════════════════════════════════════════════════════════════════════════
  // 28. Native Threaded Comments System (URN Targeting, Moderation, Reactions)
  // ══════════════════════════════════════════════════════════════════════════
  if (options.comments) {
    const commentsConfig: CommentsOptions =
      typeof options.comments === "object" ? options.comments : {}

    const commentsPrefix = commentsConfig.prefix || "/api/comments"

    // Public / private runtimeConfig
    const commentsRc = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<
      string,
      any
    >
    // Server runtimeConfig
    commentsRc.flare = commentsRc.flare || {}
    commentsRc.flare.comments = {
      ...commentsConfig,
      requireAuth: Boolean(commentsConfig.requireAuth),
      defaultStatus: commentsConfig.defaultStatus || "pending",
      autoApproveAuth: Boolean(commentsConfig.autoApproveAuth),
      threadDepth: commentsConfig.threadDepth ?? 3,
      maxLength: commentsConfig.maxLength ?? 5000,
      prefix: commentsPrefix,
      moderation: {
        action: "reject",
        blockAdultContent: true,
        maxLinks: 2,
        duplicateWindowMs: 300000,
        ...(typeof commentsConfig.moderation === "object" ? commentsConfig.moderation : {}),
      },
    }

    // Public runtimeConfig
    commentsRc.public = commentsRc.public || {}
    commentsRc.public.flare = commentsRc.public.flare || {}
    commentsRc.public.flare.comments = {
      requireAuth: Boolean(commentsConfig.requireAuth),
      threadDepth: commentsConfig.threadDepth ?? 3,
      reactions: commentsConfig.reactions !== false,
      prefix: commentsPrefix,
    }

    process.env.FLARE_COMMENTS_DEFAULT_STATUS = commentsConfig.defaultStatus || "pending"
    process.env.FLARE_COMMENTS_REQUIRE_AUTH = commentsConfig.requireAuth ? "1" : "0"
    process.env.FLARE_COMMENTS_AUTO_APPROVE_AUTH = commentsConfig.autoApproveAuth ? "1" : "0"
    process.env.FLARE_COMMENTS_THREAD_DEPTH = String(commentsConfig.threadDepth ?? 3)
    process.env.FLARE_COMMENTS_MAX_LENGTH = String(commentsConfig.maxLength ?? 5000)

    if (commentsConfig.rateLimit?.max) {
      process.env.FLARE_COMMENTS_RATE_LIMIT_MAX = String(commentsConfig.rateLimit.max)
    }
    if (
      typeof commentsConfig.reporting === "object" &&
      commentsConfig.reporting.autoHideThreshold
    ) {
      process.env.FLARE_COMMENTS_AUTO_HIDE_THRESHOLD = String(
        commentsConfig.reporting.autoHideThreshold,
      )
    }
    if (Array.isArray(commentsConfig.reactions)) {
      process.env.FLARE_COMMENTS_REACTIONS = JSON.stringify(commentsConfig.reactions)
    }

    addImports([
      {
        name: "useComments",
        from: resolver.resolve("./runtime/app/composables/comments"),
      },
    ])

    addServerImports([
      {
        name: "createComment",
        from: resolver.resolve("./runtime/server/utils/comments"),
      },
      {
        name: "queryComments",
        from: resolver.resolve("./runtime/server/utils/comments"),
      },
      {
        name: "getComment",
        from: resolver.resolve("./runtime/server/utils/comments"),
      },
      {
        name: "updateCommentStatus",
        from: resolver.resolve("./runtime/server/utils/comments"),
      },
      {
        name: "deleteComment",
        from: resolver.resolve("./runtime/server/utils/comments"),
      },
      {
        name: "reportComment",
        from: resolver.resolve("./runtime/server/utils/comments"),
      },
      {
        name: "reactToComment",
        from: resolver.resolve("./runtime/server/utils/comments"),
      },
      {
        name: "batchModerateComments",
        from: resolver.resolve("./runtime/server/utils/comments"),
      },
    ])

    addNitroPlugin(resolver.resolve("./runtime/server/plugins/comments"))
  }
}
