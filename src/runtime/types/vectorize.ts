export type VectorizeDistanceMetric = "cosine" | "euclidean" | "dot-product"

export type VectorizeVectorValues = number[] | Float32Array | Float64Array

export interface VectorizeVector {
  /** Unique identifier for the vector */
  id: string
  /** Dense vector embedding values */
  values: VectorizeVectorValues
  /** Optional namespace to group vectors within an index */
  namespace?: string
  /** Optional key-value metadata attached to the vector */
  metadata?: Record<string, unknown>
}

export interface VectorizeMatch {
  /** Vector identifier */
  id: string
  /** Similarity score relative to the query vector */
  score: number
  /** Vector values (if returnValues was set to true) */
  values?: number[]
  /** Namespace (if present) */
  namespace?: string
  /** Metadata attached to the vector (if returnMetadata was requested) */
  metadata?: Record<string, unknown>
}

export interface VectorizeQueryOptions {
  /** Maximum number of nearest neighbors to return (default: 5, max: 100) */
  topK?: number
  /** Whether to return the raw vector values in matches (default: false) */
  returnValues?: boolean
  /** Whether and which metadata to return: 'none', 'indexed', 'all', or boolean */
  returnMetadata?: "none" | "indexed" | "all" | boolean
  /** Filter criteria for metadata-based filtering */
  filter?: Record<string, unknown>
  /** Search only within a specific vector namespace */
  namespace?: string
}

export interface VectorizeQueryResult {
  /** Matching vector records sorted by similarity */
  matches: VectorizeMatch[]
  /** Number of returned matches */
  count: number
}

export interface VectorizeAsyncMutation {
  /** Unique ID tracking the async background mutation in Vectorize */
  mutationId: string
}

export interface VectorizeIndexDetails {
  /** Dimensionality of the vectors stored in the index (e.g. 768, 1536) */
  dimensions: number
  /** Distance metric used for nearest-neighbor calculation */
  metric: VectorizeDistanceMetric
  /** Approximate number of vectors stored */
  vectorCount?: number
  /** The most recent mutation ID that has been indexed */
  processedUpToMutation?: string
}

export interface VectorizeIndex {
  /** Query the index with a vector to find its nearest neighbors */
  query(
    vector: VectorizeVectorValues,
    options?: VectorizeQueryOptions,
  ): Promise<VectorizeQueryResult>
  /** Insert new vectors into the index */
  insert(vectors: VectorizeVector[]): Promise<VectorizeAsyncMutation>
  /** Insert or update vectors by ID in the index */
  upsert(vectors: VectorizeVector[]): Promise<VectorizeAsyncMutation>
  /** Delete vectors from the index by their IDs */
  deleteByIds(ids: string[]): Promise<VectorizeAsyncMutation>
  /** Retrieve vectors from the index by their IDs */
  getByIds(ids: string[]): Promise<VectorizeVector[]>
  /** Retrieve index metadata and statistics */
  describe(): Promise<VectorizeIndexDetails>
}

export interface NuxtFlareVectorize extends VectorizeIndex {
  /** Access the raw underlying Cloudflare VectorizeIndex binding */
  raw(bindingName?: string): VectorizeIndex
}
