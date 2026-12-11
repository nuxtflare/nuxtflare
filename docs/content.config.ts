import { defineCollection, defineContentConfig, z } from "@nuxt/content"

export default defineContentConfig({
  collections: {
    docs: defineCollection({
      type: "page",
      source: "1.docs/**",
    }),
    blog: defineCollection({
      type: "page",
      source: "blog/**",
      schema: z.object({
        title: z.string(),
        description: z.string(),
        date: z.string(),
        image: z.string().optional(),
        badge: z
          .object({
            label: z.string(),
            color: z
              .enum(["primary", "secondary", "success", "info", "warning", "error", "neutral"])
              .optional(),
          })
          .optional(),
        authors: z
          .array(
            z.object({
              name: z.string(),
              description: z.string().optional(),
              to: z.string().optional(),
              avatar: z
                .object({
                  src: z.string(),
                  alt: z.string().optional(),
                })
                .optional(),
            }),
          )
          .optional(),
      }),
    }),
    blogIndex: defineCollection({
      type: "data",
      source: "blog.yml",
      schema: z.object({
        title: z.string(),
        description: z.string(),
      }),
    }),
    content: defineCollection({
      type: "page",
      source: {
        include: "**/*.md",
        exclude: ["1.docs/**", "blog/**"],
      },
    }),
  },
})
