import type { RequestEvent } from "nuxt/server"

import type {
  ChunkOptions,
  RAGDocument,
  RAGChunkMatch,
  RAGPipelineConfig,
  RAGQueryOptions,
  RAGContextResult,
  RAGAnswerOptions,
  RAGAnswerResult,
  RAGPipeline,
  AgentTool,
  AutoRag,
  AutoRagIndexable,
  AutoRagIndexOptions,
  AutoRagIndexResult,
  AutoRagSearchOptions,
  AutoRagSearchResult,
  AutoRagAnswerOptions,
  AutoRagAnswerResult,
  AutoRagSyncR2Options,
  AutoRagSyncR2Result,
} from "../../../types"

export type {
  ChunkOptions,
  RAGDocument,
  RAGChunk,
  RAGChunkMatch,
  RAGPipelineConfig,
  RAGQueryOptions,
  RAGContextResult,
  RAGAnswerOptions,
  RAGAnswerResult,
  RAGPipeline,
  AutoRag,
  AutoRagIndexable,
  AutoRagIndexInput,
  AutoRagIndexOptions,
  AutoRagIndexResult,
  AutoRagSearchOptions,
  AutoRagSearchResult,
  AutoRagAnswerOptions,
  AutoRagAnswerResult,
  AutoRagSyncR2Options,
  AutoRagSyncR2Result,
} from "../../../types"
import { getR2Binding } from "../../blob"
import { getVectorizeBinding } from "../../vectorize"
import { embedText, generateText, defineTool } from "./ai"

// ══════════════════════════════════════════════════════════════════════════════
// In-Memory Dev Mock Vector Store for Local Development & Tests
// ══════════════════════════════════════════════════════════════════════════════

interface DevMockRAGItem {
  id: string
  vector: number[]
  documentId: string
  chunkIndex: number
  totalChunks: number
  text: string
  namespace?: string
  metadata?: Record<string, any>
}

const GLOBAL_RAG_KEY = "__flare_dev_mock_rag__"

function getDevMockRAGStore(): Map<string, DevMockRAGItem> {
  const g = globalThis as any
  if (!g[GLOBAL_RAG_KEY]) {
    g[GLOBAL_RAG_KEY] = new Map<string, DevMockRAGItem>()
  }
  return g[GLOBAL_RAG_KEY]
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length !== b.length) return 0
  let dotProduct = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  if (normA === 0 || normB === 0) return 0
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB))
}

// ══════════════════════════════════════════════════════════════════════════════
// Recursive Contextual Text Splitter
// ══════════════════════════════════════════════════════════════════════════════

const DEFAULT_SEPARATORS = ["\n\n", "\n", ". ", "? ", "! ", "; ", ", ", " "]

/**
 * Splits raw text into overlapping contextual chunks respecting paragraph, sentence, and word
 * boundaries.
 *
 * @example
 *   ;```ts
 *   const chunks = splitTextIntoChunks("Long document content...", {
 *     chunkSize: 500,
 *     chunkOverlap: 50,
 *   })
 *   ```
 */
export function splitTextIntoChunks(text: string, options?: ChunkOptions): string[] {
  if (!text || typeof text !== "string") return []

  const chunkSize = Math.max(1, options?.chunkSize ?? 800)
  const rawOverlap = options?.chunkOverlap ?? 100
  const chunkOverlap = Math.max(0, Math.min(rawOverlap, chunkSize - 1))
  const separators = options?.separators ?? DEFAULT_SEPARATORS

  const cleanText = text.trim()
  if (cleanText.length <= chunkSize) {
    return [cleanText]
  }

  function splitRecursive(content: string, separatorIndex: number): string[] {
    if (content.length <= chunkSize) {
      return [content]
    }

    if (separatorIndex >= separators.length) {
      // Fallback: hard slice into chunks with guaranteed monotonic advancement
      const hardChunks: string[] = []
      const step = Math.max(1, chunkSize - chunkOverlap)
      let start = 0
      while (start < content.length) {
        const end = Math.min(start + chunkSize, content.length)
        hardChunks.push(content.slice(start, end))
        start += step
      }
      return hardChunks
    }

    const separator = separators[separatorIndex]
    const parts = content.split(separator)
    const chunks: string[] = []
    let currentChunk = ""

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      if (!part) continue

      // If a single part exceeds chunkSize, recursively split it before continuing
      if (part.length > chunkSize) {
        if (currentChunk.trim().length > 0) {
          chunks.push(currentChunk.trim())
          currentChunk = ""
        }
        const subChunks = splitRecursive(part, separatorIndex + 1)
        chunks.push(...subChunks)
        continue
      }

      const candidate = currentChunk ? `${currentChunk}${separator}${part}` : part

      if (candidate.length <= chunkSize) {
        currentChunk = candidate
      } else {
        if (currentChunk.trim().length > 0) {
          chunks.push(currentChunk.trim())
        }
        // Calculate overlap start while ensuring the new chunk does not exceed chunkSize
        if (chunkOverlap > 0 && currentChunk.length > chunkOverlap) {
          const overlapText = currentChunk.slice(currentChunk.length - chunkOverlap)
          const overlapCandidate = `${overlapText}${separator}${part}`
          currentChunk = overlapCandidate.length <= chunkSize ? overlapCandidate : part
        } else {
          currentChunk = part
        }
      }
    }

    if (currentChunk.trim().length > 0) {
      chunks.push(currentChunk.trim())
    }

    return chunks
  }

  return splitRecursive(cleanText, 0)
    .map((c) => c.trim())
    .filter((c) => c.length > 0)
}

// ══════════════════════════════════════════════════════════════════════════════
// createRAGPipeline Factory
// ══════════════════════════════════════════════════════════════════════════════

/**
 * Creates an edge-native RAG (Retrieval-Augmented Generation) pipeline backed by Cloudflare
 * Vectorize and Workers AI.
 *
 * @example
 *   ;```ts
 *   // server/utils/rag.ts
 *   export const docsRAG = createRAGPipeline({
 *     binding: "VECTORIZE",
 *     embeddingModel: "@cf/baai/bge-base-en-v1.5",
 *   })
 *
 *   // Ingest docs:
 *   await docsRAG.indexDocument({ id: "auth-guide", text: "..." })
 *
 *   // Answer questions:
 *   const { answer, sources } = await docsRAG.answer("How do I enable MFA?")
 *   ```
 */
// Track chunk counts per document for precise Vectorize deletion
const _docChunkCounts = new Map<string, number>()

export function createRAGPipeline(config?: RAGPipelineConfig): RAGPipeline {
  const bindingName = config?.binding || "VECTORIZE"
  const aiBindingName = config?.aiBinding || "AI"
  const embeddingModel = config?.embeddingModel || "@cf/baai/bge-base-en-v1.5"
  const llmModel = config?.llmModel || "@cf/meta/llama-3.3-70b-instruct"
  const defaultChunking = config?.chunking || { chunkSize: 800, chunkOverlap: 100 }
  const defaultNamespace = config?.namespace

  function resolveVectorize(event?: RequestEvent) {
    try {
      return getVectorizeBinding(bindingName, event || config?.event)
    } catch {
      return null
    }
  }

  const pipeline: RAGPipeline = {
    chunkText(text: string, options?: ChunkOptions): string[] {
      return splitTextIntoChunks(text, { ...defaultChunking, ...options })
    },

    async indexDocument(
      doc: RAGDocument,
      options?: { chunking?: ChunkOptions; event?: RequestEvent },
    ): Promise<{ chunksIndexed: number; mutationId?: string }> {
      const chunkTexts = splitTextIntoChunks(doc.text, { ...defaultChunking, ...options?.chunking })
      if (chunkTexts.length === 0) {
        return { chunksIndexed: 0 }
      }

      const namespace = doc.namespace || defaultNamespace
      const event = options?.event || config?.event

      // Generate embeddings in batch
      let embeddings: number[][] = []
      try {
        embeddings = await embedText(chunkTexts, {
          model: embeddingModel,
          binding: aiBindingName,
          event,
        })
      } catch {
        // Dev mock fallback embeddings: deterministic pseudo-vector of 768 floats
        embeddings = chunkTexts.map((txt) => {
          const vec = Array.from({ length: 768 }, () => 0)
          for (let i = 0; i < txt.length; i++) {
            vec[i % 768] = (vec[i % 768] + txt.charCodeAt(i)) / 1000
          }
          return vec
        })
      }

      const vectors = chunkTexts.map((text, i) => {
        const chunkId = `${doc.id}#chunk-${i}`
        const values = embeddings[i] || Array.from({ length: 768 }, () => 0)
        const metadata = {
          ...doc.metadata,
          documentId: doc.id,
          chunkIndex: i,
          totalChunks: chunkTexts.length,
          text,
        }
        return {
          id: chunkId,
          values,
          namespace,
          metadata,
        }
      })

      const vectorize = resolveVectorize(event)
      let mutationId: string | undefined

      if (vectorize) {
        const res = await vectorize.upsert(vectors)
        mutationId = res?.mutationId
      } else {
        // In-memory dev mock store
        const store = getDevMockRAGStore()
        for (const v of vectors) {
          store.set(v.id, {
            id: v.id,
            vector: v.values as number[],
            documentId: doc.id,
            chunkIndex: v.metadata.chunkIndex,
            totalChunks: v.metadata.totalChunks,
            text: v.metadata.text,
            namespace: v.namespace,
            metadata: v.metadata,
          })
        }
        mutationId = `mock_mut_${Date.now()}`
      }

      _docChunkCounts.set(doc.id, vectors.length)
      return { chunksIndexed: vectors.length, mutationId }
    },

    async indexDocuments(
      docs: RAGDocument[],
      options?: { chunking?: ChunkOptions; batchSize?: number; event?: RequestEvent },
    ): Promise<{ totalIndexed: number; totalChunks: number }> {
      const batchSize = options?.batchSize || 10
      let totalChunks = 0

      for (let i = 0; i < docs.length; i += batchSize) {
        const batch = docs.slice(i, i + batchSize)
        await Promise.all(
          batch.map(async (doc) => {
            const res = await pipeline.indexDocument(doc, options)
            totalChunks += res.chunksIndexed
          }),
        )
      }

      return { totalIndexed: docs.length, totalChunks }
    },

    async deleteDocument(
      documentId: string,
      options?: {
        maxChunks?: number
        chunksCount?: number
        totalChunks?: number
        event?: RequestEvent
      },
    ): Promise<void> {
      const knownCount = _docChunkCounts.get(documentId)
      const count =
        options?.chunksCount ?? options?.totalChunks ?? knownCount ?? options?.maxChunks ?? 100
      const idsToDelete: string[] = []
      for (let i = 0; i < count; i++) {
        idsToDelete.push(`${documentId}#chunk-${i}`)
      }
      _docChunkCounts.delete(documentId)

      const vectorize = resolveVectorize(options?.event || config?.event)
      if (vectorize) {
        // Cloudflare Vectorize deleteByIds accepts up to 1,000 IDs per request
        const batchSize = 1000
        for (let i = 0; i < idsToDelete.length; i += batchSize) {
          const slice = idsToDelete.slice(i, i + batchSize)
          await vectorize.deleteByIds(slice)
        }
      } else {
        const store = getDevMockRAGStore()
        for (const [id, item] of store.entries()) {
          if (item.documentId === documentId) {
            store.delete(id)
          }
        }
      }
    },

    async query(queryText: string, options?: RAGQueryOptions): Promise<RAGChunkMatch[]> {
      const topK = options?.topK || 5
      const minScore = options?.minScore ?? 0.0
      const namespace = options?.namespace || defaultNamespace
      const event = options?.event || config?.event

      let queryVector: number[] = []
      try {
        const emb = await embedText(queryText, {
          model: embeddingModel,
          binding: aiBindingName,
          event,
        })
        queryVector = emb[0] || []
      } catch {
        queryVector = Array.from({ length: 768 }, () => 0)
        for (let i = 0; i < queryText.length; i++) {
          queryVector[i % 768] = (queryVector[i % 768] + queryText.charCodeAt(i)) / 1000
        }
      }

      const vectorize = resolveVectorize(event)
      if (vectorize) {
        const res = await vectorize.query(queryVector, {
          topK,
          returnMetadata: "all",
          namespace,
          filter: options?.filter,
        })

        const matches: RAGChunkMatch[] = []
        for (const m of res.matches || []) {
          if (m.score < minScore) continue
          const meta = m.metadata || {}
          matches.push({
            id: m.id,
            text: typeof meta.text === "string" ? meta.text : "",
            documentId:
              typeof meta.documentId === "string"
                ? meta.documentId
                : m.id.split("#chunk-")[0] || m.id,
            chunkIndex: typeof meta.chunkIndex === "number" ? meta.chunkIndex : 0,
            totalChunks: typeof meta.totalChunks === "number" ? meta.totalChunks : 1,
            score: m.score,
            metadata: meta,
          })
        }
        return matches
      } else {
        // Dev mock fallback similarity calculation
        const store = getDevMockRAGStore()
        const candidates: Array<{ item: DevMockRAGItem; score: number }> = []

        for (const item of store.values()) {
          if (namespace && item.namespace !== namespace) continue
          // Basic keyword match + vector cosine sim
          const sim = cosineSimilarity(queryVector, item.vector)
          const queryWords = queryText
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length > 2)
          const matchCount = queryWords.filter((w) => item.text.toLowerCase().includes(w)).length
          const keywordScore = queryWords.length > 0 ? (matchCount / queryWords.length) * 0.9 : 0
          const score = Math.max(sim, keywordScore)

          if (score >= minScore) {
            candidates.push({ item, score })
          }
        }

        candidates.sort((a, b) => b.score - a.score)
        return candidates.slice(0, topK).map(({ item, score }) => ({
          id: item.id,
          text: item.text,
          documentId: item.documentId,
          chunkIndex: item.chunkIndex,
          totalChunks: item.totalChunks,
          score,
          metadata: item.metadata || {},
        }))
      }
    },

    async retrieveContext(queryText: string, options?: RAGQueryOptions): Promise<RAGContextResult> {
      const matches = await this.query(queryText, options)

      if (matches.length === 0) {
        return {
          contextText: "No relevant documents found.",
          matches: [],
        }
      }

      const blocks = matches.map((m, idx) => {
        const title = m.metadata.title || m.documentId
        const sourceInfo = m.metadata.url ? ` (${m.metadata.url})` : ""
        return `[Source ${idx + 1}: ${title}${sourceInfo} | Relevance: ${(m.score * 100).toFixed(0)}%]\n${m.text}`
      })

      return {
        contextText: blocks.join("\n\n"),
        matches,
      }
    },

    async answer(queryText: string, options?: RAGAnswerOptions): Promise<RAGAnswerResult> {
      const { contextText, matches } = await this.retrieveContext(queryText, options)

      const defaultSystem =
        "You are an intelligent, factual assistant. Answer the user's question accurately based strictly on the provided Context below.\n" +
        "If the context does not contain sufficient information to answer the question, state honestly that the documentation does not contain this information.\n" +
        "Cite the relevant Source numbers when quoting facts."

      const systemPrompt = `${options?.system || defaultSystem}\n\nContext:\n${contextText}`

      let answer = ""
      try {
        answer = await generateText({
          model: llmModel,
          system: systemPrompt,
          prompt: queryText,
          temperature: options?.temperature ?? 0.2,
          maxTokens: options?.maxTokens,
          binding: aiBindingName,
          event: options?.event || config?.event,
        })
      } catch {
        answer = `[Dev Mock] Based on ${matches.length} retrieved context sources, here is the answer for: "${queryText}".`
      }

      return {
        answer,
        sources: matches,
        query: queryText,
      }
    },

    asTool(toolOptions?: {
      name?: string
      description?: string
      topK?: number
      minScore?: number
    }): AgentTool {
      return defineTool({
        name: toolOptions?.name || "searchKnowledge",
        description:
          toolOptions?.description ||
          "Search knowledge base and documentation for factual context and technical references.",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "The search query or technical keywords to search for",
            },
          },
          required: ["query"],
        },
        async execute({ query }: { query: string }) {
          const { contextText, matches } = await pipeline.retrieveContext(query, {
            topK: toolOptions?.topK,
            minScore: toolOptions?.minScore,
          })
          return {
            resultsCount: matches.length,
            context: contextText,
          }
        },
      })
    },
  }

  return pipeline
}

// ══════════════════════════════════════════════════════════════════════════════
// AutoRAG: Cloudflare Managed Edge RAG Facade
// ══════════════════════════════════════════════════════════════════════════════

/**
 * Creates an AutoRAG edge engine instance backed by Workers AI and Vectorize.
 *
 * Automatically handles text chunking, embedding generation via Workers AI, Vectorize ingestion,
 * and semantic query matching with zero pipeline boilerplate.
 *
 * @example
 *   ;```ts
 *   const customAutoRag = createAutoRag({
 *     binding: "VECTORIZE_DOCS",
 *     embeddingModel: "@cf/baai/bge-base-en-v1.5",
 *   })
 *   ```
 */
export function createAutoRag(config?: RAGPipelineConfig): AutoRag {
  const pipeline = createRAGPipeline(config)

  const engine: AutoRag = {
    async index(
      input: AutoRagIndexable,
      options?: AutoRagIndexOptions,
    ): Promise<AutoRagIndexResult> {
      let docText = ""
      let docId = options?.id
      let docMetadata: Record<string, any> = { ...options?.metadata }
      let namespace = options?.namespace

      if (typeof input === "string") {
        if (input.startsWith("r2://")) {
          // Format: r2://[bucket/]key
          const raw = input.slice(5)
          const slashIdx = raw.indexOf("/")
          let bucketName = options?.bucket
          let key = raw
          if (!bucketName && slashIdx !== -1) {
            const potentialBucket = raw.slice(0, slashIdx)
            try {
              const env = getR2Binding(potentialBucket, options?.event)
              if (env) {
                bucketName = potentialBucket
                key = raw.slice(slashIdx + 1)
              }
            } catch {
              bucketName = "BUCKET"
              key = raw
            }
          }
          if (!bucketName) {
            bucketName = "BUCKET"
          }
          const bucket = getR2Binding(bucketName, options?.event)
          const obj = await bucket.get(key)
          if (!obj) {
            throw new Error(`AutoRAG: R2 object not found at key: ${key}`)
          }
          docText = await obj.text()
          docId = docId || key
          docMetadata = { ...docMetadata, key, size: obj.size }
        } else {
          docText = input
          docId = docId || `doc_${Math.random().toString(36).slice(2, 10)}`
        }
      } else if (input && typeof input === "object") {
        if ("key" in input && (!("text" in input) || !input.text)) {
          const bucketName = input.bucket || options?.bucket || "BUCKET"
          const key = input.key
          const bucket = getR2Binding(bucketName, options?.event)
          const obj = await bucket.get(key)
          if (!obj) {
            throw new Error(`AutoRAG: R2 object not found at key: ${key}`)
          }
          docText = await obj.text()
          docId = docId || input.id || key
          docMetadata = { ...docMetadata, ...input.metadata, key, size: obj.size }
          namespace = namespace || input.namespace
        } else {
          docText = (input as any).text || ""
          docId = docId || (input as any).id || `doc_${Math.random().toString(36).slice(2, 10)}`
          docMetadata = { ...docMetadata, ...(input as any).metadata }
          if ((input as any).title) {
            docMetadata.title = (input as any).title
          }
          namespace = namespace || (input as any).namespace
        }
      }

      if (!docText) {
        return { documentId: docId || "", chunksIndexed: 0 }
      }

      const res = await pipeline.indexDocument(
        {
          id: docId!,
          text: docText,
          metadata: docMetadata,
          namespace,
        },
        {
          chunking: options?.chunking,
          event: options?.event,
        },
      )

      return {
        documentId: docId!,
        chunksIndexed: res.chunksIndexed,
        mutationId: res.mutationId,
      }
    },

    async search(query: string, options?: AutoRagSearchOptions): Promise<AutoRagSearchResult> {
      const { contextText, matches } = await pipeline.retrieveContext(query, options)
      return {
        matches,
        contextText,
        totalCount: matches.length,
      }
    },

    async answer(query: string, options?: AutoRagAnswerOptions): Promise<AutoRagAnswerResult> {
      return await pipeline.answer(query, options)
    },

    async delete(documentId: string, options?: { maxChunks?: number; event?: any }): Promise<void> {
      await pipeline.deleteDocument(documentId, options)
    },

    async syncR2(options?: AutoRagSyncR2Options): Promise<AutoRagSyncR2Result> {
      const bucketName = options?.bucket || "BUCKET"
      const prefix = options?.prefix
      const allowedExts = options?.extensions || [
        ".md",
        ".txt",
        ".json",
        ".csv",
        ".html",
        ".markdown",
      ]
      const errors: string[] = []
      let indexedCount = 0
      let skippedCount = 0

      try {
        const bucket = getR2Binding(bucketName, options?.event)
        const listed = await bucket.list({ prefix })
        const objects = listed?.objects || []

        for (const obj of objects) {
          const key = obj.key
          const isText = allowedExts.some((ext) => key.toLowerCase().endsWith(ext))
          if (!isText) {
            skippedCount++
            continue
          }

          try {
            const item = await bucket.get(key)
            if (!item) {
              skippedCount++
              continue
            }
            const text = await item.text()
            await engine.index(
              {
                id: key,
                text,
                metadata: { key, size: obj.size, syncedAt: new Date().toISOString() },
                namespace: options?.namespace,
              },
              { event: options?.event },
            )
            indexedCount++
          } catch (err: any) {
            errors.push(`Failed to index ${key}: ${err?.message || String(err)}`)
          }
        }
      } catch (err: any) {
        errors.push(`Failed to access R2 bucket ${bucketName}: ${err?.message || String(err)}`)
      }

      return {
        indexedCount,
        skippedCount,
        ...(errors.length > 0 ? { errors } : {}),
      }
    },

    asTool(options?: {
      name?: string
      description?: string
      topK?: number
      minScore?: number
    }): AgentTool {
      return pipeline.asTool(options)
    },
  }

  return engine
}

/**
 * Global default AutoRAG edge singleton.
 *
 * Provides high-level zero-pipeline ingestion and semantic search:
 *
 * @example
 *   ;```ts
 *   import { autorag } from "nuxtflare/server"
 *
 *   // Ingest text
 *   await autorag.index("NuxtFlare is a Cloudflare edge framework...")
 *
 *   // Search knowledge
 *   const { matches, contextText } = await autorag.search("What is NuxtFlare?")
 *
 *   // Grounded Q&A
 *   const { answer, sources } = await autorag.answer("What is NuxtFlare?")
 *   ```
 */
export const autorag: AutoRag = createAutoRag()

/** Alias for {@link createAutoRag}. */
export const useAutoRag = createAutoRag
