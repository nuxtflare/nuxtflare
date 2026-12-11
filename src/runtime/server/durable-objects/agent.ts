import "#flare/agents-registry"
import type { DurableObjectState, AgentMessage, AgentTool, AgentDefinition } from "../../../types"
import { getAgentDefinition } from "../utils/ai"

interface ExtractedToolCall {
  id: string
  name: string
  arguments: Record<string, any>
}

/** Normalizes tool definitions from either an array [tool1, tool2] or a record { tool1, tool2 }. */
function normalizeTools(
  toolsInput?: Record<string, AgentTool> | AgentTool[],
): Map<string, AgentTool> {
  const map = new Map<string, AgentTool>()
  if (!toolsInput) return map

  if (Array.isArray(toolsInput)) {
    for (const t of toolsInput) {
      if (t && t.name) {
        map.set(t.name, t)
      }
    }
  } else if (typeof toolsInput === "object") {
    for (const [key, t] of Object.entries(toolsInput)) {
      if (t) {
        map.set(t.name || key, { ...t, name: t.name || key })
      }
    }
  }
  return map
}

/**
 * Robustly parses tool calls from Workers AI responses, JSON schemas, or tool payloads. Supports:
 *
 * 1. Workers AI / OpenAI native tool_calls array
 * 2. Llama 3.1/3.3 <tool_call> tags
 * 3. Markdown ```json code blocks
 * 4. Raw JSON strings
 */
function extractToolCalls(res: any, accumulatedText: string): ExtractedToolCall[] {
  const calls: ExtractedToolCall[] = []

  // 1. Direct tool_calls field on Workers AI response
  const rawCalls = res?.tool_calls || res?.toolCalls
  if (Array.isArray(rawCalls) && rawCalls.length > 0) {
    for (const tc of rawCalls) {
      const name = tc.name || tc.function?.name
      let args = tc.arguments || tc.function?.arguments || {}
      if (typeof args === "string") {
        try {
          args = JSON.parse(args)
        } catch {}
      }
      if (name) {
        calls.push({
          id: tc.id || `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
          name,
          arguments: args,
        })
      }
    }
  }

  // 2. Llama 3.1 & 3.3 <tool_call> tags: <tool_call>{"name": "...", "arguments": {...}}</tool_call>
  if (calls.length === 0 && accumulatedText) {
    const xmlRegex = /<tool_call>([\s\S]*?)<\/tool_call>/gi
    let xmlMatch: RegExpExecArray | null
    while ((xmlMatch = xmlRegex.exec(accumulatedText)) !== null) {
      try {
        const parsed = JSON.parse(xmlMatch[1].trim())
        const name = parsed.name || parsed.function?.name
        const args = parsed.arguments || parsed.parameters || parsed.function?.arguments || {}
        if (name) {
          calls.push({
            id: parsed.id || `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
            name,
            arguments: typeof args === "string" ? JSON.parse(args) : args,
          })
        }
      } catch {}
    }
  }

  // 3. Fallback: Parse markdown JSON block if model outputs tool call syntax in text
  if (calls.length === 0 && accumulatedText) {
    try {
      const match = accumulatedText.match(/```(?:json)?\s*(\{[\s\S]*?"name"[\s\S]*?\})\s*```/i)
      if (match && match[1]) {
        const parsed = JSON.parse(match[1])
        const name = parsed.name || parsed.function?.name
        if (name && (parsed.arguments || parsed.parameters || parsed.function?.arguments)) {
          calls.push({
            id: parsed.id || `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
            name,
            arguments: parsed.arguments || parsed.parameters || parsed.function?.arguments || {},
          })
        }
      }
    } catch {}
  }

  // 4. Raw JSON object
  if (calls.length === 0 && accumulatedText) {
    const trimmed = accumulatedText.trim()
    if (trimmed.startsWith("{") && trimmed.endsWith("}") && trimmed.includes('"name"')) {
      try {
        const parsed = JSON.parse(trimmed)
        const name = parsed.name || parsed.function?.name
        if (name && (parsed.arguments || parsed.parameters || parsed.function?.arguments)) {
          calls.push({
            id: parsed.id || `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
            name,
            arguments: parsed.arguments || parsed.parameters || parsed.function?.arguments || {},
          })
        }
      } catch {}
    }
  }

  return calls
}

/** Removes <tool_call> tags from assistant text output before presenting to client. */
function cleanAssistantReply(text?: string): string {
  return (text || "").replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "").trim()
}

export class NuxtFlareAgentDO {
  ctx: DurableObjectState
  env: Record<string, any>
  agentDefinition: AgentDefinition | null = null

  constructor(ctx: DurableObjectState, env: Record<string, any>) {
    this.ctx = ctx
    this.env = env
  }

  /**
   * Cloudflare Durable Object Alarm trigger. Enables scheduled wakeups, delayed reminders, and
   * background agent tasks.
   */
  async alarm(): Promise<void> {
    const scheduledTask = await this.ctx.storage.get<any>("scheduled_task")
    const agentName = await this.ctx.storage.get<string>("agentName")
    if (agentName && !this.agentDefinition) {
      this.agentDefinition = getAgentDefinition(agentName) || null
    }

    if (scheduledTask && this.agentDefinition) {
      console.log(
        `[flare:agent] Alarm fired for agent "${this.agentDefinition.name}":`,
        scheduledTask,
      )
      if (typeof this.agentDefinition.onMessage === "function") {
        const state = (await this.ctx.storage.get<Record<string, any>>("state")) || {}
        const messages = (await this.ctx.storage.get<AgentMessage[]>("messages")) || []
        const toolsMap = normalizeTools(this.agentDefinition.tools)
        const toolsRecord: Record<string, AgentTool> = Object.fromEntries(toolsMap.entries())

        const context = {
          agentId: this.agentDefinition.name,
          agentName: this.agentDefinition.name,
          state,
          setState: async (newState: Record<string, any>): Promise<void> => {
            const merged = { ...state, ...newState }
            await this.ctx.storage.put("state", merged)
          },
          messages,
          saveMessages: async (newMessages: AgentMessage[]) => {
            await this.ctx.storage.put("messages", newMessages)
          },
          tools: toolsRecord,
          env: this.env,
          setAlarm: async (timestamp: number | Date) => {
            const time = timestamp instanceof Date ? timestamp.getTime() : timestamp
            if (typeof (this.ctx.storage as any).setAlarm === "function") {
              await (this.ctx.storage as any).setAlarm(time)
            }
          },
        }

        try {
          await this.agentDefinition.onMessage(scheduledTask, context)
        } catch (err) {
          console.error(`[flare:agent] Error in alarm onMessage handler:`, err)
        }
      }
      await this.ctx.storage.delete("scheduled_task")
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const pathname = url.pathname

    try {
      // 1. GET /history - Fetch conversation history
      if (request.method === "GET" && pathname.endsWith("/history")) {
        if (this.ctx.storage?.sql) {
          try {
            this.ctx.storage.sql.exec(
              "CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, role TEXT, content TEXT, createdAt INTEGER)",
            )
            const rows = this.ctx.storage.sql
              .exec<AgentMessage>("SELECT * FROM messages ORDER BY createdAt ASC")
              .toArray()
            if (rows.length > 0) {
              return Response.json({ messages: rows })
            }
          } catch {}
        }
        const messages = (await this.ctx.storage.get<AgentMessage[]>("messages")) || []
        return Response.json({ messages })
      }

      // 2. POST /clear - Reset conversation history
      if (request.method === "POST" && pathname.endsWith("/clear")) {
        if (this.ctx.storage?.sql) {
          try {
            this.ctx.storage.sql.exec("DELETE FROM messages")
          } catch {}
        }
        await this.ctx.storage.delete("messages")
        return Response.json({ success: true, messages: [] })
      }

      // 3. GET /state - Retrieve custom agent state
      if (request.method === "GET" && pathname.endsWith("/state")) {
        const state = (await this.ctx.storage.get<Record<string, any>>("state")) || {}
        return Response.json({ state })
      }

      // 4. POST /state - Update custom agent state
      if (request.method === "POST" && pathname.endsWith("/state")) {
        const body = (await request.json()) as Record<string, any>
        const currentState = (await this.ctx.storage.get<Record<string, any>>("state")) || {}
        const newState = { ...currentState, ...body }
        await this.ctx.storage.put("state", newState)
        return Response.json({ success: true, state: newState })
      }

      // 5. POST /chat - Chat turn with ReAct autonomous tool execution and streaming
      if (request.method === "POST") {
        const body = (await request.json()) as any
        const agentName: string = body.agentName || ""

        // Resolve agent definition from in-memory server registry if not yet set
        if (agentName) {
          await this.ctx.storage.put("agentName", agentName)
          const registered = getAgentDefinition(agentName)
          if (registered) {
            this.agentDefinition = registered
          }
        } else if (!this.agentDefinition) {
          const storedName = await this.ctx.storage.get<string>("agentName")
          if (storedName) {
            this.agentDefinition = getAgentDefinition(storedName) || null
          }
        }

        const userContent: string =
          typeof body.message === "string" ? body.message : body.message?.content || ""
        const stream = body.stream !== false
        const systemPrompt =
          body.system || this.agentDefinition?.system || "You are a helpful assistant."
        const model = body.model || this.agentDefinition?.model || "@cf/meta/llama-3.3-70b-instruct"
        const maxSteps = Math.min(
          Math.max(1, body.maxSteps ?? this.agentDefinition?.maxSteps ?? 5),
          20,
        )
        const maxContextMessages = Math.min(
          Math.max(1, body.maxContextMessages ?? this.agentDefinition?.maxContextMessages ?? 30),
          100,
        )
        const gateway = body.gateway || this.agentDefinition?.gateway

        // Merge tools from agent definition and request body
        const toolMap = new Map<string, AgentTool>()
        const defTools = normalizeTools(this.agentDefinition?.tools)
        for (const [k, v] of defTools.entries()) toolMap.set(k, v)
        const reqTools = normalizeTools(body.tools)
        for (const [k, v] of reqTools.entries()) {
          if (!toolMap.has(k)) {
            toolMap.set(k, v)
          }
        }

        // Format tools for Cloudflare Workers AI function calling
        const formattedTools = Array.from(toolMap.values()).map((t) => ({
          name: t.name,
          description: t.description || "",
          parameters: t.parameters || { type: "object", properties: {} },
          type: "function" as const,
          function: {
            name: t.name,
            description: t.description || "",
            parameters: t.parameters || { type: "object", properties: {} },
          },
        }))

        // Enhance system prompt with explicit tool descriptions to guarantee execution across all models
        let enhancedSystemPrompt = systemPrompt
        if (toolMap.size > 0) {
          const toolDescriptions = Array.from(toolMap.values())
            .map(
              (t) =>
                `- ${t.name}: ${t.description || "Custom tool"}. Parameters: ${JSON.stringify(t.parameters || {})}`,
            )
            .join("\n")
          enhancedSystemPrompt += `\n\nYou have access to the following tools:\n${toolDescriptions}\nWhen using a tool, you can call it natively or output: <tool_call>{"name": "toolName", "arguments": {...}}</tool_call>.`
        }

        // Load and sliding-window prune history
        let messages: AgentMessage[] =
          (await this.ctx.storage.get<AgentMessage[]>("messages")) || []

        const userMsg: AgentMessage = {
          id: `msg_${Date.now()}_u`,
          role: "user",
          content: userContent,
          createdAt: Date.now(),
        }
        messages.push(userMsg)

        if (messages.length > maxContextMessages) {
          messages = messages.slice(-maxContextMessages)
        }

        const aiBinding = this.env.AI

        // Helper to execute an individual tool in-process
        const executeTool = async (name: string, args: Record<string, any>) => {
          const tool = toolMap.get(name)
          if (!tool || typeof tool.execute !== "function") {
            return { error: `Tool "${name}" is not implemented or missing execute function.` }
          }
          let resolvedArgs = args
          if (tool.parameters && typeof (tool.parameters as any).safeParse === "function") {
            const validation = (tool.parameters as any).safeParse(args)
            if (!validation.success) {
              return {
                error: `Invalid arguments for tool "${name}": ${validation.error.message}`,
              }
            }
            resolvedArgs = validation.data
          }
          const currentState = (await this.ctx.storage.get<Record<string, any>>("state")) || {}
          const toolContext = {
            env: this.env,
            storage: this.ctx.storage,
            state: currentState,
            setState: async (newState: Record<string, any>) => {
              const curr = (await this.ctx.storage.get<Record<string, any>>("state")) || {}
              const merged = { ...curr, ...newState }
              await this.ctx.storage.put("state", merged)
              return merged
            },
            agentName,
            getBinding: (bName: string) => this.env[bName],
          }
          try {
            return await tool.execute(resolvedArgs, toolContext)
          } catch (err: any) {
            return { error: err?.message || String(err) }
          }
        }

        // ── STREAMING SSE PATH ──────────────────────────────────────────────────
        if (stream) {
          const { readable, writable } = new TransformStream()
          const writer = writable.getWriter()
          const encoder = new TextEncoder()

          const sendSSE = async (event: string, data: any) => {
            const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
            await writer.write(encoder.encode(payload))
          }

          void (async () => {
            try {
              let assistantFinalReply = ""

              if (!aiBinding || typeof aiBinding.run !== "function") {
                // Local dev mock when Cloudflare AI binding is not configured
                let matchedTool: AgentTool | undefined
                for (const [name, tool] of toolMap.entries()) {
                  if (userContent.toLowerCase().includes(name.toLowerCase())) {
                    matchedTool = tool
                    break
                  }
                }

                if (matchedTool) {
                  const callId = `call_${Date.now()}`
                  await sendSSE("tool-call", {
                    id: callId,
                    name: matchedTool.name,
                    arguments: {},
                  })

                  const toolResult = await executeTool(matchedTool.name!, {})

                  await sendSSE("tool-result", {
                    id: callId,
                    name: matchedTool.name,
                    result: toolResult,
                  })

                  assistantFinalReply = `[Dev Mock] Executed tool "${matchedTool.name}" with result: ${typeof toolResult === "object" ? JSON.stringify(toolResult, null, 2) : String(toolResult)}`
                  await sendSSE("text-delta", { delta: assistantFinalReply })
                } else {
                  const toolNames = Array.from(toolMap.keys())
                  assistantFinalReply =
                    toolNames.length > 0
                      ? `[Dev Mock] Agent "${agentName || "default"}" received: "${userContent}". Discovered tools: [${toolNames.join(", ")}]. Mention a tool name to test its execution locally, or configure Cloudflare Workers AI in wrangler.json for live inference.`
                      : `[Dev Mock] Echo from agent: "${userContent}". To use live inference, configure Cloudflare Workers AI in wrangler.json.`

                  await sendSSE("text-delta", { delta: assistantFinalReply })
                }
              } else {
                // Autonomous ReAct Execution Loop (up to maxSteps)
                for (let step = 0; step < maxSteps; step++) {
                  const aiMessages = [
                    { role: "system", content: enhancedSystemPrompt },
                    ...messages.map((m) => {
                      const msg: any = { role: m.role, content: m.content || "" }
                      if (m.name) msg.name = m.name
                      if (m.toolCalls) {
                        msg.tool_calls = m.toolCalls.map((tc) => ({
                          id: tc.id,
                          type: "function",
                          function: {
                            name: tc.name,
                            arguments:
                              typeof tc.arguments === "string"
                                ? tc.arguments
                                : JSON.stringify(tc.arguments),
                          },
                        }))
                      }
                      if (m.toolCallId) msg.tool_call_id = m.toolCallId
                      return msg
                    }),
                  ]

                  const isLastStep = step === maxSteps - 1
                  const aiOptions: any = {
                    messages: aiMessages,
                    stream: isLastStep || formattedTools.length === 0,
                  }
                  if (gateway) {
                    aiOptions.gateway = gateway
                  }
                  if (formattedTools.length > 0 && !isLastStep) {
                    aiOptions.tools = formattedTools
                  }

                  let stepReply = ""
                  let stepToolCalls: ExtractedToolCall[] = []

                  if (aiOptions.stream) {
                    const aiStream = await aiBinding.run(model, aiOptions)
                    if (aiStream && typeof aiStream.getReader === "function") {
                      const reader = aiStream.getReader()
                      const decoder = new TextDecoder()
                      let sseBuffer = ""

                      while (true) {
                        const { done, value } = await reader.read()
                        if (done) {
                          if (sseBuffer.trim().startsWith("data: ")) {
                            const dataStr = sseBuffer.trim().slice(6).trim()
                            if (dataStr !== "[DONE]") {
                              try {
                                const parsed = JSON.parse(dataStr)
                                const delta = parsed.response || parsed.delta?.content || ""
                                if (delta) {
                                  stepReply += delta
                                  await sendSSE("text-delta", { delta })
                                }
                                if (parsed.tool_calls) {
                                  const calls = extractToolCalls(parsed, stepReply)
                                  stepToolCalls.push(...calls)
                                }
                              } catch {}
                            }
                          }
                          break
                        }
                        sseBuffer += decoder.decode(value, { stream: true })
                        const lines = sseBuffer.split("\n")
                        sseBuffer = lines.pop() || ""

                        for (const line of lines) {
                          if (line.startsWith("data: ")) {
                            const dataStr = line.slice(6).trim()
                            if (dataStr === "[DONE]") continue
                            try {
                              const parsed = JSON.parse(dataStr)
                              const delta = parsed.response || parsed.delta?.content || ""
                              if (delta) {
                                stepReply += delta
                                await sendSSE("text-delta", { delta })
                              }
                              if (parsed.tool_calls) {
                                const calls = extractToolCalls(parsed, stepReply)
                                stepToolCalls.push(...calls)
                              }
                            } catch {}
                          }
                        }
                      }
                    } else if (aiStream && typeof aiStream === "object" && "response" in aiStream) {
                      stepReply = aiStream.response
                      await sendSSE("text-delta", { delta: stepReply })
                    }
                  } else {
                    // Non-streaming intermediate ReAct step to evaluate tool calls
                    const result = await aiBinding.run(model, aiOptions)
                    stepReply = result?.response || ""
                    stepToolCalls = extractToolCalls(result, stepReply)
                  }

                  // If text contained <tool_call> tags, extract them
                  if (stepToolCalls.length === 0 && stepReply.includes("<tool_call>")) {
                    stepToolCalls = extractToolCalls(null, stepReply)
                  }

                  // If the model invoked tools, execute them and continue the loop
                  if (stepToolCalls.length > 0) {
                    const cleanReply = cleanAssistantReply(stepReply)
                    const toolCallMsg: AgentMessage = {
                      id: `msg_${Date.now()}_tc_${step}`,
                      role: "assistant",
                      content: cleanReply,
                      toolCalls: stepToolCalls,
                      createdAt: Date.now(),
                    }
                    messages.push(toolCallMsg)

                    for (const call of stepToolCalls) {
                      await sendSSE("tool-call", {
                        id: call.id,
                        name: call.name,
                        arguments: call.arguments,
                      })

                      const toolResult = await executeTool(call.name, call.arguments)

                      await sendSSE("tool-result", {
                        id: call.id,
                        name: call.name,
                        result: toolResult,
                      })

                      // Append tool output to conversation
                      const toolResultMsg: AgentMessage = {
                        id: `msg_${Date.now()}_tr_${call.id}`,
                        role: "tool",
                        name: call.name,
                        toolCallId: call.id,
                        content:
                          typeof toolResult === "string" ? toolResult : JSON.stringify(toolResult),
                        createdAt: Date.now(),
                      }
                      messages.push(toolResultMsg)
                    }

                    // Continue to next turn with tool results in context
                    continue
                  }

                  // No tools invoked — we have our final text response
                  assistantFinalReply = cleanAssistantReply(stepReply)
                  break
                }
              }

              const assistantMsg: AgentMessage = {
                id: `msg_${Date.now()}_a`,
                role: "assistant",
                content: assistantFinalReply,
                createdAt: Date.now(),
              }
              messages.push(assistantMsg)
              await this.ctx.storage.put("messages", messages)

              await sendSSE("done", {
                id: assistantMsg.id,
                content: assistantFinalReply,
                messages,
              })
            } catch (err: any) {
              await sendSSE("error", { message: err?.message || "Agent execution failed" })
            } finally {
              await writer.close()
            }
          })()

          return new Response(readable, {
            headers: {
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-cache, no-transform",
              Connection: "keep-alive",
            },
          })
        }

        // ── NON-STREAMING JSON PATH ──────────────────────────────────────────────
        let assistantReply = ""

        if (!aiBinding || typeof aiBinding.run !== "function") {
          let matchedTool: AgentTool | undefined
          for (const [name, tool] of toolMap.entries()) {
            if (userContent.toLowerCase().includes(name.toLowerCase())) {
              matchedTool = tool
              break
            }
          }

          if (matchedTool) {
            const toolResult = await executeTool(matchedTool.name!, {})
            assistantReply = `[Dev Mock] Executed tool "${matchedTool.name}" with result: ${typeof toolResult === "object" ? JSON.stringify(toolResult, null, 2) : String(toolResult)}`
          } else {
            const toolNames = Array.from(toolMap.keys())
            assistantReply =
              toolNames.length > 0
                ? `[Dev Mock] Agent "${agentName || "default"}" received: "${userContent}". Discovered tools: [${toolNames.join(", ")}].`
                : `[Dev Mock] Echo from agent: "${userContent}".`
          }
        } else {
          // Autonomous ReAct Execution Loop (up to maxSteps)
          for (let step = 0; step < maxSteps; step++) {
            const aiMessages = [
              { role: "system", content: enhancedSystemPrompt },
              ...messages.map((m) => {
                const msg: any = { role: m.role, content: m.content || "" }
                if (m.name) msg.name = m.name
                if (m.toolCalls) {
                  msg.tool_calls = m.toolCalls.map((tc) => ({
                    id: tc.id,
                    type: "function",
                    function: {
                      name: tc.name,
                      arguments:
                        typeof tc.arguments === "string"
                          ? tc.arguments
                          : JSON.stringify(tc.arguments),
                    },
                  }))
                }
                if (m.toolCallId) msg.tool_call_id = m.toolCallId
                return msg
              }),
            ]

            const isLastStep = step === maxSteps - 1
            const aiOptions: any = {
              messages: aiMessages,
            }
            if (gateway) {
              aiOptions.gateway = gateway
            }
            if (formattedTools.length > 0 && !isLastStep) {
              aiOptions.tools = formattedTools
            }

            const result = await aiBinding.run(model, aiOptions)
            const stepReply = result?.response || ""
            let stepToolCalls = extractToolCalls(result, stepReply)

            if (stepToolCalls.length === 0 && stepReply.includes("<tool_call>")) {
              stepToolCalls = extractToolCalls(null, stepReply)
            }

            if (stepToolCalls.length > 0) {
              const cleanReply = cleanAssistantReply(stepReply)
              const toolCallMsg: AgentMessage = {
                id: `msg_${Date.now()}_tc_${step}`,
                role: "assistant",
                content: cleanReply,
                toolCalls: stepToolCalls,
                createdAt: Date.now(),
              }
              messages.push(toolCallMsg)

              for (const call of stepToolCalls) {
                const toolResult = await executeTool(call.name, call.arguments)
                const toolResultMsg: AgentMessage = {
                  id: `msg_${Date.now()}_tr_${call.id}`,
                  role: "tool",
                  name: call.name,
                  toolCallId: call.id,
                  content: typeof toolResult === "string" ? toolResult : JSON.stringify(toolResult),
                  createdAt: Date.now(),
                }
                messages.push(toolResultMsg)
              }
              continue
            }

            assistantReply = cleanAssistantReply(stepReply)
            break
          }
        }

        const assistantMsg: AgentMessage = {
          id: `msg_${Date.now()}_a`,
          role: "assistant",
          content: assistantReply,
          createdAt: Date.now(),
        }
        messages.push(assistantMsg)
        if (this.ctx.storage?.sql) {
          try {
            this.ctx.storage.sql.exec(
              "CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, role TEXT, content TEXT, createdAt INTEGER)",
            )
            for (const m of messages) {
              this.ctx.storage.sql.exec(
                "INSERT OR REPLACE INTO messages (id, role, content, createdAt) VALUES (?, ?, ?, ?)",
                m.id || `msg_${Date.now()}`,
                m.role,
                m.content,
                m.createdAt || Date.now(),
              )
            }
          } catch {}
        }
        await this.ctx.storage.put("messages", messages)

        return Response.json({
          id: assistantMsg.id,
          reply: assistantReply,
          message: assistantMsg,
          messages,
        })
      }

      return new Response("Not Found", { status: 404 })
    } catch (err: any) {
      return Response.json({ error: err?.message || "Internal Server Error" }, { status: 500 })
    }
  }
}
