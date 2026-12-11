/**
 * Shared in-memory store for Agent definitions and conversation histories. Persists across dev
 * reloads via globalThis.
 */

export interface AgentMessageRecord {
  id: string
  role: "user" | "assistant" | "system"
  content: string
  timestamp: string
  model?: string
  latencyMs?: number
}

export interface AgentSessionRecord {
  id: string
  name: string
  description: string
  status: "idle" | "busy"
  model: string
  systemPrompt: string
  tools: string[]
  createdAt: number
  messages: AgentMessageRecord[]
}

const GLOBAL_AGENTS_KEY = "__flare_dev_mock_agents__"

export function getDevMockAgentsStore(): Map<string, AgentSessionRecord> {
  const g = globalThis as any
  if (!g[GLOBAL_AGENTS_KEY]) {
    g[GLOBAL_AGENTS_KEY] = new Map<string, AgentSessionRecord>([
      [
        "agent_chat",
        {
          id: "agent_chat",
          name: "Chat Assistant",
          description: "General-purpose chat agent with persistent edge state and memory.",
          status: "idle",
          model: "@cf/meta/llama-3.3-70b-instruct",
          systemPrompt:
            "You are a helpful, knowledgeable AI assistant running on Cloudflare Workers edge runtime.",
          tools: ["searchDocs", "fetchContext"],
          createdAt: Date.now() - 86400000,
          messages: [
            {
              id: "msg_1",
              role: "assistant",
              content:
                "Hello! I am your Edge Chat Assistant running on Cloudflare Durable Objects. How can I help you today?",
              timestamp: new Date(Date.now() - 3600000).toISOString(),
              model: "@cf/meta/llama-3.3-70b-instruct",
            },
          ],
        },
      ],
      [
        "agent_support",
        {
          id: "agent_support",
          name: "Support Bot",
          description:
            "Customer support agent with automatic tier escalation and knowledge base access.",
          status: "idle",
          model: "@cf/meta/llama-3.1-8b-instruct",
          systemPrompt:
            "You are a friendly customer support agent. Answer questions concisely and escalate unresolved inquiries.",
          tools: ["lookupTicket", "escalateToHuman"],
          createdAt: Date.now() - 86400000 * 2,
          messages: [
            {
              id: "msg_2",
              role: "assistant",
              content:
                "Welcome to Customer Support! Please provide your order or ticket ID to get started.",
              timestamp: new Date(Date.now() - 7200000).toISOString(),
              model: "@cf/meta/llama-3.1-8b-instruct",
            },
          ],
        },
      ],
    ])
  }
  return g[GLOBAL_AGENTS_KEY]
}
