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

::u-page-section{title="Database" description="Serverless SQLite on Cloudflare D1 with Drizzle ORM. Define your schema once — db, schema, and all Drizzle helpers are auto-imported everywhere. Migrations run with nf db migrate, schema diffing catches breaking changes, and Hyperdrive connects your existing Postgres." orientation="horizontal" icon="i-lucide-database"}

:::code-group

```ts [Schema]
// flare/db/schema/posts.ts
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

export const post = sqliteTable("post", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  published: integer("published", { mode: "boolean" }).default(false),
  createdAt: integer("created_at", { mode: "timestamp" }).$defaultFn(() => new Date()),
})
```

```ts [Query]
// server/api/posts.get.ts — db, schema, eq, desc are all auto-imported
export default defineEventHandler(async () => {
  return await db
    .select()
    .from(schema.post)
    .where(eq(schema.post.published, true))
    .orderBy(desc(schema.post.createdAt))
})
```

```ts [Mutation]
// server/api/posts.post.ts
export default defineEventHandler(async (event) => {
  const { title, slug } = await readBody(event)

  const [post] = await db.insert(schema.post).values({ title, slug, published: false }).returning()

  return post
})
```

```ts [Zod]
// flare/db/zod.ts — auto-generated Zod schemas from your Drizzle tables
import { createInsertSchema, createSelectSchema } from "drizzle-zod"

export const insertPostSchema = createInsertSchema(post)
export const selectPostSchema = createSelectSchema(post)
```

:::

::

::u-separator
::

::u-page-section{title="Auth" description="Edge-native auth built on D1 and sealed cookies — no external auth service needed. Email & password, passkeys, OAuth providers, TOTP 2FA, magic links, RBAC, organizations, and impersonation all included. Sessions are sealed at the edge, validated in under 1ms." orientation="horizontal" reverse icon="i-lucide-lock"}

:::code-group

```ts [Protected Route]
// server/api/settings.get.ts
export default defineEventHandler(async (event) => {
  // Throws 401 if no valid session
  const { user, orgId } = await requireAuth(event)

  // Throws 403 if user lacks the role
  await requireRole(event, "admin")

  return { user, orgId }
})
```

```vue [Client Session]
<!-- app/pages/dashboard.vue -->
<script setup lang="ts">
const { user, loggedIn, signOut } = useAuth()
</script>

<template>
  <div v-if="loggedIn">
    <p>Welcome back, {{ user.email }}</p>
    <button @click="signOut()">Sign out</button>
  </div>
</template>
```

```ts [RBAC]
// server/api/admin.get.ts
export default defineEventHandler(async (event) => {
  // Fine-grained permission check
  await requirePermission(event, "posts:delete")

  return { ok: true }
})
```

```ts [Passkeys]
// app/pages/login.vue — register and authenticate with WebAuthn
const { registerPasskey, loginWithPasskey } = useAuth()

await registerPasskey({ username: user.email })
await loginWithPasskey()
```

:::

::

::u-separator
::

::u-page-section{title="Storage" description="R2 object storage with zero egress fees, Workers KV for sub-millisecond reads, and an edge cache layer with SWR and tag-based invalidation. All three are auto-imported as blob, kv, and cache — no SDK setup or credentials in your code." orientation="horizontal" icon="i-lucide-hard-drive"}

:::code-group

```ts [Blob / R2]
// server/api/upload.post.ts
export default defineEventHandler(async (event) => {
  const form = await readFormData(event)
  const file = form.get("file") as File

  const object = await blob.put(`uploads/${file.name}`, file, {
    contentType: file.type,
    addRandomSuffix: true,
  })

  return { url: object.pathname }
})
```

```ts [KV]
// server/api/stats.get.ts
export default defineEventHandler(async () => {
  const count = (await kv.get<number>("stats:visits")) ?? 0
  await kv.set("stats:visits", count + 1, { ttl: 86400 })
  return { visits: count + 1 }
})
```

```ts [Cache]
// server/utils/posts.ts — cached with SWR and tag invalidation
export const getPublishedPosts = defineCachedFunction(async () => db.select().from(schema.post), {
  maxAge: 60,
  tags: ["posts"],
})

// Invalidate from anywhere
await purgeCache({ tags: ["posts"] })
```

:::

::

::u-separator
::

::u-page-section{title="Realtime" description="WebSocket rooms backed by Cloudflare Durable Objects. Connections hibernate for free when idle — you only pay for active CPU time. Add presence, cursors, and live state to any route with a single composable." orientation="horizontal" reverse icon="i-lucide-radio"}

:::code-group

```ts [Room]
// server/api/room/[id].ts
export default defineEventHandler(async (event) => {
  const roomId = getRouterParam(event, "id")!

  // Upgrade to WebSocket and join the DO room
  return useRealtime(event, roomId)
})
```

```ts [Broadcast]
// server/api/messages.post.ts
export default defineEventHandler(async (event) => {
  const { roomId, text } = await readBody(event)
  const { user } = await requireAuth(event)

  await broadcastToRoom(roomId, "message", {
    userId: user.id,
    text,
    at: Date.now(),
  })

  return { ok: true }
})
```

```vue [Client]
<!-- app/pages/room/[id].vue -->
<script setup lang="ts">
const { messages, presence, send } = useRoom(() => `/api/room/${route.params.id}`)
</script>

<template>
  <div v-for="m in messages" :key="m.at">
    {{ m.text }}
  </div>
  <p>{{ presence.length }} online</p>
</template>
```

:::

::

::u-separator
::

::u-page-section{title="AI Agents" description="Stateful agents backed by Durable Objects — each agent instance has persistent memory, streams responses, and can call tools against your own D1 database. Workers AI runs the model, Vectorize powers RAG over your content, MCP exposes your app as tools." orientation="horizontal" icon="i-lucide-bot"}

:::code-group

```ts [Define Agent]
// server/agents/assistant.ts
export default defineAgent({
  name: "assistant",
  model: "@cf/meta/llama-3.3-70b-instruct",
  system: "Helpful assistant with access to the app database.",
  tools: [
    defineTool({
      name: "searchPosts",
      description: "Search published posts by keyword",
      schema: z.object({ query: z.string() }),
      async run({ query }) {
        return db
          .select()
          .from(schema.post)
          .where(like(schema.post.title, `%${query}%`))
      },
    }),
  ],
})
```

```vue [Chat UI]
<!-- app/pages/chat.vue -->
<script setup lang="ts">
const { messages, send, status } = useAgentChat({
  agent: "assistant",
  stream: true,
})
</script>

<template>
  <div v-for="m in messages" :key="m.id" :class="m.role === 'user' ? 'text-right' : ''">
    {{ m.content }}
  </div>
  <input @keydown.enter="(e) => send((e.target as HTMLInputElement).value)" />
</template>
```

```ts [MCP Server]
// server/mcp/tools/search.ts — expose app tools over MCP
export default defineMcpTool({
  name: "search_posts",
  description: "Search published posts",
  schema: z.object({ query: z.string() }),
  async run({ query }) {
    return db
      .select()
      .from(schema.post)
      .where(like(schema.post.title, `%${query}%`))
  },
})
```

:::

::

::u-separator
::

::u-page-section{title="Background Work" description="Cloudflare Queues for fire-and-forget jobs, durable multi-step Workflows that survive failures and timeouts, and Cron triggers for scheduled tasks. Everything runs on your account — no third-party job queue needed." orientation="horizontal" reverse icon="i-lucide-workflow"}

:::code-group

```ts [Queue]
// server/queues/emails.ts
export default defineQueue({
  name: "emails",
  async handle(batch) {
    for (const message of batch.messages) {
      await sendMail(message.body)
      message.ack()
    }
  },
})

// Dispatch from any route
await queue("emails").send({ to: user.email, template: "welcome" })
```

```ts [Workflow]
// server/workflows/onboarding.ts
export default defineWorkflow({
  name: "onboarding",
  async run(event, step) {
    const user = await step.do("create-user", async () =>
      db.insert(schema.user).values(event.payload).returning(),
    )

    await step.sleep("wait-before-email", "10 minutes")

    await step.do("send-welcome", async () => sendMail({ to: user.email, template: "welcome" }))
  },
})
```

```ts [Cron]
// nuxt.config.ts
flare: {
  cron: {
    'digest-emails': '0 9 * * 1',   // Every Monday 9am
    'cleanup-sessions': '0 0 * * *', // Every midnight
  }
}

// server/tasks/digest-emails.ts
export default defineTask({
  async run() {
    const users = await db.select().from(schema.user)
    for (const user of users) {
      await sendMail({ to: user.email, template: 'digest' })
    }
  },
})
```

:::

::

::u-separator
::

::home-features
::

::home-cta
::
