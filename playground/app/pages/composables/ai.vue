<script setup lang="ts">
import { ref } from "vue"

const prompt = ref("Explain edge computing in Cloudflare Workers in 3 bullet points.")
const response = ref<any>(null)
const loading = ref(false)
const duration = ref<number | null>(null)

async function generate() {
  if (!prompt.value.trim()) return
  loading.value = true
  response.value = null
  const start = Date.now()
  try {
    const res = await $fetch<any>("/api/ai", {
      method: "POST",
      body: { prompt: prompt.value },
    })
    duration.value = Date.now() - start
    response.value = res
  } catch (err: any) {
    duration.value = Date.now() - start
    response.value = { error: err.message }
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <PlaygroundPanel
    title="Workers AI (useAI)"
    description="Llama 3 text streaming and Vector embeddings testbed."
    icon="i-lucide-sparkles"
  >
    <div class="space-y-6">
      <div>
        <h2 class="text-xl font-bold">Workers AI Inference Playground (useAI)</h2>
        <p class="text-xs text-gray-500">
          Run serverless GPU LLM inference directly on Cloudflare Workers edge via
          @cf/meta/llama-3.1-8b-instruct.
        </p>
      </div>

      <!-- Prompt Box -->
      <UCard>
        <div class="space-y-4">
          <UFormField label="User Prompt">
            <UTextarea
              v-model="prompt"
              :rows="3"
              class="w-full"
              placeholder="Enter prompt for Llama 3..."
            />
          </UFormField>

          <div class="flex items-center justify-between">
            <UButton
              label="Generate AI Response"
              color="primary"
              icon="i-lucide-sparkles"
              :loading="loading"
              @click="generate"
            />

            <UBadge
              v-if="duration != null"
              color="neutral"
              variant="subtle"
              size="sm"
              class="font-mono"
            >
              Latency: {{ duration }}ms
            </UBadge>
          </div>
        </div>
      </UCard>

      <!-- Response Preview -->
      <UCard>
        <template #header>
          <h3 class="font-bold text-sm">Response Output</h3>
        </template>

        <div
          v-if="response?.response"
          class="p-4 bg-gray-50 dark:bg-gray-800/50 rounded-xl text-sm leading-relaxed whitespace-pre-wrap"
        >
          {{ response.response }}
        </div>
        <UAlert
          v-else-if="response?.error"
          color="error"
          icon="i-lucide-x-circle"
          :description="response.error"
        />
        <div v-else class="py-8 text-center text-xs text-gray-400">
          Enter a prompt and click Generate to run Workers AI.
        </div>

        <!-- Raw Payload -->
        <details v-if="response" class="pt-4 text-xs">
          <summary
            class="cursor-pointer text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
          >
            Inspect Raw Output
          </summary>
          <pre
            class="mt-2 p-3 bg-gray-100 dark:bg-gray-950 rounded-lg text-[11px] font-mono overflow-x-auto"
            >{{ JSON.stringify(response, null, 2) }}</pre>
        </details>
      </UCard>
    </div>
  </PlaygroundPanel>
</template>
