import { useRuntimeConfig } from "nuxt/app"
import { ref } from "vue"

import type {
  ResumableUploadOptions,
  UseResumableUploadReturn,
  ResumableUploadSession,
  UploadedFile,
} from "../../../types"

/**
 * High-performance edge composable for chunked, resumable large file uploads directly to Cloudflare
 * R2 using Multipart Uploads.
 *
 * Supports pausing, resuming, aborting, and granular reactive progress tracking.
 *
 * @example
 *   ```vue
 *   <script setup>
 *   const { upload, pause, resume, abort, isUploading, isPaused, progress, currentPart, totalParts } = useResumableUpload()
 *
 *   async function handleFile(e) {
 *   const file = e.target.files[0]
 *   const result = await upload(file, {
 *   chunkSize: 5 * 1024 * 1024, // 5MB chunks
 *   onProgress: (p) => console.log(`Progress: ${p}%`)
 *   })
 *   }
 *   </script>
 *   ```
 */
export function useResumableUpload(
  initialOptions: ResumableUploadOptions = {},
): UseResumableUploadReturn {
  const runtimeConfig = useRuntimeConfig()
  const storageConfig =
    (runtimeConfig.public as any)?.flare?.storage ||
    (runtimeConfig.public as any)?.flare?.blob ||
    {}
  const prefix = storageConfig.prefix || "/api/storage"

  const isUploading = ref(false)
  const isPaused = ref(false)
  const progress = ref(0)
  const uploadedBytes = ref(0)
  const totalBytes = ref(0)
  const currentPart = ref(0)
  const totalParts = ref(0)
  const error = ref<Error | null>(null)

  let activeSession: ResumableUploadSession | null = null
  let activeFile: File | Blob | null = null
  let activeOptions: ResumableUploadOptions = { ...initialOptions }
  let completedParts: Array<{ partNumber: number; etag: string }> = []
  let activeXhr: XMLHttpRequest | null = null
  let isAborted = false

  const reset = () => {
    isUploading.value = false
    isPaused.value = false
    progress.value = 0
    uploadedBytes.value = 0
    totalBytes.value = 0
    currentPart.value = 0
    totalParts.value = 0
    error.value = null
    activeSession = null
    activeFile = null
    completedParts = []
    activeXhr = null
    isAborted = false
  }

  const pause = () => {
    if (!isUploading.value || isPaused.value) return
    isPaused.value = true
    if (activeXhr) {
      activeXhr.abort()
      activeXhr = null
    }
  }

  const abort = async () => {
    isAborted = true
    if (activeXhr) {
      activeXhr.abort()
      activeXhr = null
    }

    if (activeSession) {
      try {
        await $fetch(`${prefix}/multipart/abort`, {
          method: "POST",
          body: {
            uploadId: activeSession.uploadId,
            key: activeSession.key,
          },
        })
      } catch {}
    }

    reset()
  }

  const uploadChunk = (
    session: ResumableUploadSession,
    partNumber: number,
    chunk: Blob,
  ): Promise<{ partNumber: number; etag: string }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      activeXhr = xhr

      xhr.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable) {
          const loadedSoFar = uploadedBytes.value + event.loaded
          if (totalBytes.value > 0) {
            progress.value = Math.min(99, Math.round((loadedSoFar / totalBytes.value) * 100))
            activeOptions.onProgress?.(progress.value, loadedSoFar, totalBytes.value)
          }
        }
      })

      xhr.addEventListener("load", () => {
        activeXhr = null
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText)
            uploadedBytes.value += chunk.size
            resolve({
              partNumber,
              etag: data.etag || xhr.getResponseHeader("etag") || `etag_${partNumber}`,
            })
          } catch (err: any) {
            reject(new Error(`Failed to parse chunk response: ${err.message}`))
          }
        } else {
          reject(new Error(`Chunk upload failed with status ${xhr.status}: ${xhr.statusText}`))
        }
      })

      xhr.addEventListener("error", () => {
        activeXhr = null
        reject(new Error(`Network error uploading part ${partNumber}`))
      })

      xhr.addEventListener("abort", () => {
        activeXhr = null
        reject(new Error(`Part ${partNumber} upload was aborted or paused`))
      })

      const url = `${prefix}/multipart/part?uploadId=${encodeURIComponent(session.uploadId)}&key=${encodeURIComponent(session.key)}&partNumber=${partNumber}`
      xhr.open("PUT", url)
      xhr.withCredentials = true
      xhr.setRequestHeader("Content-Type", "application/octet-stream")
      xhr.send(chunk)
    })
  }

  const processQueue = async (): Promise<UploadedFile> => {
    if (!activeSession || !activeFile) {
      throw new Error("No active resumable upload session.")
    }

    const session = activeSession
    const file = activeFile
    const chunkSize = session.chunkSize

    while (currentPart.value <= totalParts.value) {
      if (isAborted) {
        throw new Error("Upload aborted")
      }

      if (isPaused.value) {
        return new Promise<UploadedFile>((_, reject) => {
          reject(new Error("Upload paused"))
        })
      }

      const partNum = currentPart.value
      const start = (partNum - 1) * chunkSize
      const end = Math.min(file.size, start + chunkSize)
      const chunk = file.slice(start, end)

      try {
        const partResult = await uploadChunk(session, partNum, chunk)
        completedParts.push(partResult)
        currentPart.value++
      } catch (err: any) {
        if (isPaused.value) {
          throw new Error("Upload paused")
        }
        error.value = err
        activeOptions.onError?.(err)
        throw err
      }
    }

    // Complete upload
    try {
      const completed = (await $fetch(`${prefix}/multipart/complete`, {
        method: "POST",
        body: {
          uploadId: session.uploadId,
          key: session.key,
          parts: completedParts,
        },
      })) as UploadedFile

      progress.value = 100
      isUploading.value = false
      activeOptions.onProgress?.(100, totalBytes.value, totalBytes.value)
      activeOptions.onSuccess?.(completed)
      return completed
    } catch (err: any) {
      error.value = err
      activeOptions.onError?.(err)
      throw err
    }
  }

  const upload = async (
    file: File | Blob,
    options: ResumableUploadOptions = {},
  ): Promise<UploadedFile> => {
    reset()
    activeFile = file
    activeOptions = { ...initialOptions, ...options }
    isUploading.value = true
    totalBytes.value = file.size
    uploadedBytes.value = 0

    const filename = activeOptions.filename || (file instanceof File ? file.name : "large-upload")
    const type = (file as any).type || "application/octet-stream"
    const chunkSize = activeOptions.chunkSize || 5 * 1024 * 1024 // Default 5MB

    try {
      // 1. Create Multipart Upload Session on server
      const session = (await $fetch(`${prefix}/multipart/create`, {
        method: "POST",
        body: {
          filename,
          type,
          fileSize: file.size,
          chunkSize,
          access: activeOptions.access,
          customMetadata: activeOptions.customMetadata,
        },
      })) as ResumableUploadSession

      activeSession = session
      totalParts.value = session.totalParts || Math.ceil(file.size / chunkSize)
      currentPart.value = 1

      // 2. Process chunks
      return await processQueue()
    } catch (err: any) {
      isUploading.value = false
      error.value = err
      throw err
    }
  }

  const resume = async (): Promise<UploadedFile> => {
    if (!activeSession || !activeFile) {
      throw new Error("Cannot resume: no active session found.")
    }
    isPaused.value = false
    isUploading.value = true
    error.value = null
    return await processQueue()
  }

  return {
    upload,
    pause,
    resume,
    abort,
    isUploading,
    isPaused,
    progress,
    uploadedBytes,
    totalBytes,
    currentPart,
    totalParts,
    error,
    reset,
  }
}
