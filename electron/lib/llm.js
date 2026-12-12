/**
 * Moonshot / Kimi 对话客户端（OpenAI 兼容）
 *
 * 关键约束（来自官方文档）：
 * - K3 全系始终开启思考模式，流里会同时给 reasoning_content 与 content；
 *   我们只取 content，reasoning_content 直接丢弃（否则气泡和 TTS 会念出推演过程）。
 * - temperature / top_p / n / penalty 对 K3 是固定值，不要显式传。
 * - 多轮和工具调用必须原样回传 assistant 消息（含 tool_calls），否则会丢工具调用记录。
 */

function joinURL(baseURL, suffix) {
  return String(baseURL || "").replace(/\/+$/, "") + suffix
}

async function readErrorBody(res) {
  try {
    const text = await res.text()
    if (!text) return ""
    try {
      const json = JSON.parse(text)
      return json.error?.message || json.message || text
    } catch {
      return text
    }
  } catch {
    return ""
  }
}

/**
 * 发起一次流式补全，返回 { content, toolCalls }
 * toolCalls: [{ id, type:'function', function: { name, arguments } }]
 */
async function requestCompletion({ cfg, messages, tools, signal, onDelta }) {
  const apiKey = (cfg.llm.apiKey || "").trim()
  if (!apiKey) throw new Error("还没有填 API Key，去设置里的「模型」页填一下")

  const body = {
    model: cfg.llm.model,
    messages,
    stream: true,
    stream_options: { include_usage: true }
  }

  const effort = (cfg.llm.reasoningEffort || "").trim()
  if (effort) body.reasoning_effort = effort

  if (tools && tools.length) {
    body.tools = tools
    body.tool_choice = "auto"
  }

  const res = await fetch(joinURL(cfg.llm.baseURL, "/chat/completions"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "text/event-stream"
    },
    body: JSON.stringify(body),
    signal
  })

  if (!res.ok) {
    const detail = await readErrorBody(res)
    const err = new Error(`接口返回 ${res.status}${detail ? "：" + detail.slice(0, 300) : ""}`)
    err.status = res.status
    throw err
  }
  if (!res.body) throw new Error("响应为空")

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let content = ""
  let usage = null
  const toolCallMap = new Map()

  const handleLine = (line) => {
    const trimmed = line.trim()
    if (!trimmed || !trimmed.startsWith("data:")) return false
    const data = trimmed.slice(5).trim()
    if (!data) return false
    if (data === "[DONE]") return true

    let json
    try {
      json = JSON.parse(data)
    } catch {
      return false
    }

    if (json.usage) usage = json.usage

    const choice = json.choices && json.choices[0]
    if (!choice) return false
    const delta = choice.delta || {}

    // reasoning_content 故意忽略
    if (typeof delta.content === "string" && delta.content) {
      content += delta.content
      if (onDelta) onDelta(content)
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const part of delta.tool_calls) {
        const idx = typeof part.index === "number" ? part.index : toolCallMap.size
        let entry = toolCallMap.get(idx)
        if (!entry) {
          entry = { id: "", type: "function", function: { name: "", arguments: "" } }
          toolCallMap.set(idx, entry)
        }
        if (part.id) entry.id = part.id
        if (part.function?.name) entry.function.name += part.function.name
        if (part.function?.arguments) entry.function.arguments += part.function.arguments
      }
    }
    return false
  }

  let finished = false
  while (!finished) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })

    let newlineIdx
    while ((newlineIdx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newlineIdx)
      buffer = buffer.slice(newlineIdx + 1)
      if (handleLine(line)) {
        finished = true
        break
      }
    }
  }

  if (!finished && buffer.length) handleLine(buffer)
  try {
    reader.cancel()
  } catch {}

  const toolCalls = [...toolCallMap.values()]
    .filter((tc) => tc.function.name)
    .map((tc) => {
      if (!tc.id) tc.id = `call_${Math.random().toString(36).slice(2, 10)}`
      return tc
    })

  return { content, toolCalls, usage }
}

/**
 * 带工具调用的多轮对话
 *
 * @param {object} opts
 * @param {object} opts.cfg            完整配置
 * @param {Array}  opts.messages       已有的消息数组（不含 system，会就地追加）
 * @param {Array}  opts.tools          OpenAI 工具定义
 * @param {Function} opts.executeTool  async (name, args) => result 对象
 * @param {Function} opts.onDelta      流式增量回调 (accumulatedText)
 * @param {Function} opts.onToolStart  (name, args)
 * @param {Function} opts.onToolResult (name, result)
 * @param {AbortSignal} opts.signal
 */
async function runAgent({
  cfg,
  messages,
  tools,
  executeTool,
  onDelta,
  onToolStart,
  onToolResult,
  signal
}) {
  const maxRounds = Math.max(0, Math.min(8, cfg.llm.maxToolRounds ?? 4))
  let finalText = ""
  let round = 0

  while (round <= maxRounds) {
    if (signal?.aborted) throw new Error("已取消")

    const { content, toolCalls } = await requestCompletion({
      cfg,
      messages,
      tools,
      signal,
      onDelta
    })

    if (!toolCalls.length) {
      finalText = content
      break
    }

    if (round === maxRounds) {
      // 工具轮次用尽：把已说出的内容当结果，避免无限循环
      finalText = content || "这个我得再想想怎么弄。"
      break
    }

    // 原样回传 assistant 消息（含 tool_calls），否则后续轮次会丢上下文
    messages.push({ role: "assistant", content: content || "", tool_calls: toolCalls })

    for (const tc of toolCalls) {
      let args = {}
      try {
        args = tc.function.arguments ? JSON.parse(tc.function.arguments) : {}
      } catch {
        args = { _raw: tc.function.arguments }
      }
      if (onToolStart) onToolStart(tc.function.name, args)

      let result
      try {
        result = await executeTool(tc.function.name, args)
      } catch (e) {
        result = { ok: false, error: e?.message || String(e) }
      }

      if (onToolResult) onToolResult(tc.function.name, result)
      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        name: tc.function.name,
        content: JSON.stringify(result)
      })
    }

    round += 1
    // 工具轮次里 content 可能已吐了一部分，重置给下一轮
    finalText = ""
  }

  return { text: finalText }
}

/**
 * 连接测试：拿模型列表，最便宜的一次真实请求
 */
async function testConnection(cfg) {
  const apiKey = (cfg.llm.apiKey || "").trim()
  if (!apiKey) return { ok: false, message: "API Key 为空" }
  try {
    const res = await fetch(joinURL(cfg.llm.baseURL, "/models"), {
      headers: { Authorization: `Bearer ${apiKey}` }
    })
    if (!res.ok) {
      const detail = await readErrorBody(res)
      return { ok: false, message: `${res.status} ${detail.slice(0, 200)}` }
    }
    const json = await res.json()
    const ids = (json.data || []).map((m) => m.id)
    return {
      ok: true,
      message: `连接正常，可用模型 ${ids.length} 个`,
      models: ids
    }
  } catch (e) {
    return { ok: false, message: e?.message || String(e) }
  }
}

module.exports = { requestCompletion, runAgent, testConnection }
