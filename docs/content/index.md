---
title: NuxtFlare — The Full-Stack Edge Platform for Nuxt
description: Auth, D1 Database, Realtime, AI Agents, Email, and all Cloudflare primitives — wired together on your own Cloudflare account. Zero SaaS subscriptions, zero vendor lock-in.
navigation: false
---

::::home-hero
:::code-group

```ts [Database]
// Query D1 with bundled Drizzle ORM (db, schema & eq/desc are auto-imported)
const posts = await db
  .select()
  .from(schema.post)
  .where(eq(schema.post.published, true))
  .orderBy(desc(schema.post.createdAt))

// Insert with automatic type inference
await db.insert(schema.post).values({
  title: "Hello Cloudflare Edge",
  published: true,
})
```

```ts [Auth]
// Require an authenticated session on any Nitro route
export default defineEventHandler(async (event) => {
  const session = await requireAuth(event)

  // Check organization & role permissions
  await requireRole(event, "admin")

  return {
    user: session.user,
    orgId: session.orgId,
  }
})
```

```ts [Blob]
// Upload & serve files from R2 with $0 egress fees
export default defineEventHandler(async (event) => {
  const form = await readFormData(event)
  const file = form.get("file") as File

  await blob.put(`uploads/${file.name}`, file, {
    contentType: file.type,
    addRandomSuffix: true,
  })

  return { uploaded: file.name }
})
```

```ts [KV]
// Sub-millisecond global key-value storage on Cloudflare KV
export default defineEventHandler(async () => {
  const visits = (await kv.get<number>("stats:visits")) ?? 0

  await kv.set("stats:visits", visits + 1, {
    ttl: 3600,
  })

  return { visits: visits + 1 }
})
```

```ts [Cache]
// Edge cached functions with tag-based invalidation
export const getPublishedPosts = defineCachedFunction(
  async () => {
    return await db.select().from(schema.post)
  },
  {
    maxAge: 60,
    tags: ["posts"],
  },
)
```

```ts [AI & Realtime]
// Stateful Workers AI agent + Durable Object room broadcast
export default defineAgent({
  name: "assistant",
  model: "@cf/meta/llama-3.3-70b-instruct",
  system: "Helpful edge assistant with D1 tools.",
  tools: [searchDocsTool],
  async onMessage(ctx) {
    await broadcastToRoom("activity", "reply", { userId: ctx.userId })
  },
})
```

:::
::::

::home-primitives-strip
::

::home-bento-grid
::

::home-comparison
::

::home-cta
::
