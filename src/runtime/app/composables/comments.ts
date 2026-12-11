import { computed, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from "vue"

// @ts-ignore — Nuxt auto-import; available at runtime
import { useRuntimeConfig } from "#imports"

function getCommentsPrefix(): string {
  try {
    const cfg = useRuntimeConfig()
    return (cfg.public?.flare?.comments?.prefix as string) || "/api/comments"
  } catch {
    return "/api/comments"
  }
}

export interface CommentItem {
  id: string
  targetUrn: string
  tenantId?: string
  parentId?: string
  path: string
  depth: number
  authorName: string
  authorEmail?: string
  authorAvatar?: string
  content: string
  status: "pending" | "approved" | "spam" | "deleted"
  deletedAt?: number
  reportCount: number
  reactionCounts: Record<string, number>
  metadata: Record<string, unknown>
  createdAt: number
  updatedAt: number
  replies?: CommentItem[]
}

export interface PostCommentOptions {
  content: string
  authorName?: string
  authorEmail?: string
  parentId?: string
  turnstileToken?: string
  metadata?: Record<string, unknown>
}

export interface UseCommentsOptions {
  /** Custom API route/prefix for comments (default: `flare.comments.prefix` or `/api/comments`). */
  route?: string
  /** Group comments in hierarchical parent-child thread trees. @default true */
  threaded?: boolean
  /** Automatically fetch comments when mounted or when targetUrn changes. @default true */
  autoFetch?: boolean
  /** Filter comments by status (e.g. 'approved'). */
  status?: string
}

export interface UseCommentsReturn {
  /** Reactive list of comments (flat or nested threads). */
  comments: Ref<CommentItem[]>
  /** Whether comments are currently being loaded. */
  loading: Ref<boolean>
  /** Most recent error encountered during comment operations. */
  error: Ref<Error | null>
  /** Total count of comments for the target URN. */
  total: Ref<number>
  /** Refetches comments from the API. */
  refresh: () => Promise<void>
  /** Posts a new comment or reply. */
  post: (input: PostCommentOptions) => Promise<CommentItem | null>
  /** Deletes a comment by ID (soft or hard depending on author/admin). */
  remove: (id: string) => Promise<boolean>
  /** Reports a comment for moderation review. */
  report: (id: string, reason: string, note?: string) => Promise<boolean>
  /** Adds or toggles an emoji reaction on a comment. */
  react: (id: string, reaction: string) => Promise<boolean>
  /** Updates the moderation status of a comment. */
  updateStatus: (
    id: string,
    newStatus: "pending" | "approved" | "spam" | "deleted",
  ) => Promise<boolean>
  /** Batch moderates multiple comments. */
  batchModerate: (ids: string[], action: "approve" | "spam" | "delete") => Promise<number>
}

/**
 * Headless nested comments and moderation composable for blogs, docs, and community discussions.
 *
 * @example
 *   ;```vue
 *   <script setup lang="ts">
 *   const { comments, postComment, loading } = useComments("post:123")
 *   </script>
 *   ```
 */
export function useComments(
  targetUrn: MaybeRefOrGetter<string>,
  options: UseCommentsOptions = {},
): UseCommentsReturn {
  const { route, threaded = true, autoFetch = true, status } = options
  const prefix = route ?? getCommentsPrefix()

  const comments = ref<CommentItem[]>([]) as Ref<CommentItem[]>
  const loading = ref(false)
  const error = ref<Error | null>(null)
  const total = ref(0)

  const urn = computed(() => toValue(targetUrn) || "")

  async function fetchComments(): Promise<void> {
    const currentUrn = urn.value
    if (!currentUrn) {
      comments.value = []
      total.value = 0
      return
    }

    loading.value = true
    error.value = null

    try {
      const query: Record<string, any> = {
        targetUrn: currentUrn,
        threaded: threaded ? "true" : "false",
      }
      if (status) {
        query.status = status
      }

      // @ts-ignore
      const res = await $fetch<{ comments: CommentItem[]; total: number }>(prefix, {
        query,
      })

      comments.value = res.comments || []
      total.value = res.total || 0
    } catch (err: any) {
      error.value = err
    } finally {
      loading.value = false
    }
  }

  async function postComment(input: PostCommentOptions): Promise<CommentItem | null> {
    const currentUrn = urn.value
    if (!currentUrn) return null

    loading.value = true
    error.value = null

    try {
      // @ts-ignore
      const res = await $fetch<{ comment: CommentItem }>(prefix, {
        method: "POST",
        body: {
          targetUrn: currentUrn,
          parentId: input.parentId,
          authorName: input.authorName,
          authorEmail: input.authorEmail,
          content: input.content,
          turnstileToken: input.turnstileToken,
          metadata: input.metadata,
        },
      })

      await fetchComments()
      return res.comment
    } catch (err: any) {
      error.value = err
      throw err
    } finally {
      loading.value = false
    }
  }

  async function deleteComment(id: string): Promise<boolean> {
    try {
      // @ts-ignore
      await $fetch(`${prefix}/${encodeURIComponent(id)}`, {
        method: "DELETE",
      })
      await fetchComments()
      return true
    } catch (err: any) {
      error.value = err
      return false
    }
  }

  async function reportComment(id: string, reason: string, note?: string): Promise<boolean> {
    try {
      // @ts-ignore
      await $fetch(`${prefix}/${encodeURIComponent(id)}/report`, {
        method: "POST",
        body: { reason, note },
      })
      return true
    } catch (err: any) {
      error.value = err
      return false
    }
  }

  async function react(id: string, reaction: string): Promise<boolean> {
    try {
      // @ts-ignore
      const res = await $fetch<{ added: boolean; reactionCounts: Record<string, number> }>(
        `${prefix}/${encodeURIComponent(id)}/react`,
        {
          method: "POST",
          body: { reaction },
        },
      )

      // Optimistically or directly update local comment reactionCounts
      const updateReactionInTree = (items: CommentItem[]) => {
        for (const item of items) {
          if (item.id === id) {
            item.reactionCounts = res.reactionCounts
            return true
          }
          if (item.replies?.length) {
            if (updateReactionInTree(item.replies)) return true
          }
        }
        return false
      }

      updateReactionInTree(comments.value)
      return true
    } catch (err: any) {
      error.value = err
      return false
    }
  }

  async function updateStatus(
    id: string,
    newStatus: "pending" | "approved" | "spam" | "deleted",
  ): Promise<boolean> {
    try {
      // @ts-ignore
      await $fetch(`${prefix}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { status: newStatus },
      })
      await fetchComments()
      return true
    } catch (err: any) {
      error.value = err
      return false
    }
  }

  async function batchModerate(
    ids: string[],
    action: "approve" | "spam" | "delete",
  ): Promise<number> {
    try {
      // @ts-ignore
      const res = await $fetch<{ success: boolean; count: number }>(`${prefix}/batch`, {
        method: "POST",
        body: { ids, action },
      })
      await fetchComments()
      return res.count || 0
    } catch (err: any) {
      error.value = err
      return 0
    }
  }

  if (autoFetch) {
    watch(
      urn,
      (newUrn) => {
        if (newUrn) {
          fetchComments()
        } else {
          comments.value = []
          total.value = 0
        }
      },
      { immediate: true },
    )
  }

  return {
    comments,
    loading,
    error,
    total,
    refresh: fetchComments,
    post: postComment,
    remove: deleteComment,
    report: reportComment,
    react,
    updateStatus,
    batchModerate,
  }
}
