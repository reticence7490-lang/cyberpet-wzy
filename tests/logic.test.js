// 纯逻辑单测：人设解析 + LLM 流式拼接 + 工具轮
// 跑法（本机没装 Node 也能跑）：
//   tests\run-tests.cmd
// 或者：
//   set ELECTRON_RUN_AS_NODE=1 && node_modules\electron\dist\electron.exe tests\logic.test.js
const path = require("path")
const LIB = path.join(__dirname, "..", "electron", "lib")

const persona = require(path.join(LIB, "persona.js"))
const llm = require(path.join(LIB, "llm.js"))

let pass = 0
let fail = 0

function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      pass++
      console.log("  ok   " + name)
    })
    .catch((e) => {
      fail++
      console.log("  FAIL " + name + " -> " + (e && e.message))
    })
}

function eq(actual, expected, label) {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a !== b) throw new Error((label || "") + " expected " + b + " got " + a)
}

function sseResponse(lines) {
  const encoder = new TextEncoder()
  let i = 0
  return {
    ok: true,
    status: 200,
    body: {
      getReader() {
        return {
          read() {
            if (i >= lines.length) return Promise.resolve({ done: true, value: undefined })
            const chunk = encoder.encode(lines[i++])
            return Promise.resolve({ done: false, value: chunk })
          },
          cancel() {}
        }
      }
    }
  }
}

function makeCfg(mut) {
  return Object.assign(
    {
      pet: { name: "小九" },
      files: { root: "C:\\Users\\admin\\Documents\\桌宠工作区", allowWrite: true, requireConfirm: true },
      llm: {
        baseURL: "https://example.test/v1",
        apiKey: "sk-test",
        model: "kimi-k3.1-pro-highspeed",
        reasoningEffort: "low",
        maxToolRounds: 3,
        historyTurns: 12,
        systemPrompt: ""
      }
    },
    mut || {}
  )
}

async function main() {
  console.log("== persona ==")
  await check("parseEmotion [情绪:开心]", () => {
    const r = persona.parseEmotion("[情绪:开心]今天也一起玩吧")
    eq(r.emotion, "开心")
    eq(r.text, "今天也一起玩吧")
  })
  await check("parseEmotion 【难过】", () => {
    const r = persona.parseEmotion("【难过】被你发现了")
    eq(r.emotion, "难过")
    eq(r.text, "被你发现了")
  })
  await check("parseEmotion [好奇]", () => {
    const r = persona.parseEmotion("[好奇]那是什么呀")
    eq(r.emotion, "好奇")
    eq(r.text, "那是什么呀")
  })
  await check("parseEmotion 未知情绪保留原文", () => {
    const r = persona.parseEmotion("[复杂]嗯嗯")
    eq(r.emotion, "")
    eq(r.text, "[复杂]嗯嗯")
  })
  await check("parseEmotion 无标签", () => {
    const r = persona.parseEmotion("就一句话")
    eq(r.emotion, "")
    eq(r.text, "就一句话")
  })
  await check("expressionFor", () => {
    if (persona.expressionFor("开心") !== "expression8") throw new Error("开心映射错了")
    if (persona.expressionFor("不存在")) throw new Error("未知情绪应返回空")
  })
  await check("buildSystemPrompt 默认人设含情绪协议", () => {
    const p = persona.buildSystemPrompt(makeCfg())
    if (!p.includes("[情绪:")) throw new Error("缺少情绪协议")
    if (!p.includes("小九")) throw new Error("缺少名字")
    if (!p.includes("Markdown")) throw new Error("缺少排版约束")
    if (!p.includes("桌宠工作区")) throw new Error("缺少工作区路径")
  })
  await check("buildSystemPrompt 自定义人设也带协议", () => {
    const p = persona.buildSystemPrompt(makeCfg({ llm: { systemPrompt: "你是一只猫" } }))
    if (!p.startsWith("你是一只猫")) throw new Error("自定义人设被覆盖")
    if (!p.includes("[情绪:")) throw new Error("自定义人设丢了情绪协议")
  })
  await check("buildSystemPrompt 缺 files 不炸", () => {
    const p = persona.buildSystemPrompt({ pet: { name: "九" }, llm: {} })
    if (!p.includes("九")) throw new Error("名字丢了")
  })

  console.log("== llm.requestCompletion ==")
  await check("SSE 拼接 + reasoning 丢弃 + tool_calls 合并", async () => {
    const lines = [
      'data: {"choices":[{"delta":{"role":"assistant","reasoning_content":"我在想"}}]}\n',
      'data: {"choices":[{"delta":{"content":"你好"}}]}\n',
      'data: {"choices":[{"delta":{"content":"呀","tool_calls":[{"index":0,"id":"call_1","function":{"name":"list_","arguments":"{\\"pa"}}]}}]}\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"dir","arguments":"th\\":\\".\\"}"}}]}}]}\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"total_tokens":7}}\n',
      "data: [DONE]\n"
    ]
    const realFetch = global.fetch
    global.fetch = async () => sseResponse(lines)
    try {
      const onDelta = []
      const res = await llm.requestCompletion({
        cfg: makeCfg(),
        messages: [{ role: "user", content: "hi" }],
        tools: [],
        onDelta: (t) => onDelta.push(t)
      })
      eq(res.content, "你好呀", "content")
      if (res.content.includes("我在想")) throw new Error("reasoning_content 泄漏了")
      eq(res.toolCalls.length, 1, "toolCalls 数量")
      eq(res.toolCalls[0].id, "call_1", "id")
      eq(res.toolCalls[0].function.name, "list_dir", "name")
      eq(res.toolCalls[0].function.arguments, '{"path":"."}', "arguments")
      eq(res.usage, { total_tokens: 7 }, "usage")
      eq(onDelta, ["你好", "你好呀"], "onDelta 累积")
    } finally {
      global.fetch = realFetch
    }
  })

  console.log("== llm.runAgent ==")
  await check("工具轮 + 最终回答", async () => {
    const rounds = [
      sseResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","function":{"name":"list_dir","arguments":"{}"}}]}}]}\n',
        "data: [DONE]\n"
      ]),
      sseResponse([
        'data: {"choices":[{"delta":{"content":"目录里有 2 个东西"}}]}\n',
        "data: [DONE]\n"
      ])
    ]
    let n = 0
    const realFetch = global.fetch
    global.fetch = async () => rounds[n++]
    const messages = [{ role: "user", content: "看看目录" }]
    const called = []
    try {
      const out = await llm.runAgent({
        cfg: makeCfg(),
        messages,
        tools: [],
        executeTool: async (name, args) => {
          called.push({ name, args })
          return { ok: true, entries: ["a.txt", "b.txt"] }
        }
      })
      eq(out.text, "目录里有 2 个东西", "最终文本")
      eq(called.length, 1, "工具调用次数")
      eq(called[0].name, "list_dir", "工具名")
      const roles = messages.map((m) => m.role)
      if (roles[0] !== "user") throw new Error("原消息被破坏")
      if (!roles.includes("assistant") || !roles.includes("tool")) throw new Error("缺少 assistant/tool 消息: " + roles)
      const toolMsg = messages.find((m) => m.role === "tool")
      if (toolMsg.tool_call_id !== "call_a") throw new Error("tool_call_id 没对上")
      if (!String(toolMsg.content).includes("a.txt")) throw new Error("工具结果没回传")
    } finally {
      global.fetch = realFetch
    }
  })

  await check("轮次用尽不无限循环", async () => {
    let n = 0
    const realFetch = global.fetch
    global.fetch = async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c' +
          n +
          '","function":{"name":"list_dir","arguments":"{}"}}]}}]}\n',
        "data: [DONE]\n"
      ])
    n = 1
    try {
      const out = await llm.runAgent({
        cfg: makeCfg(),
        messages: [{ role: "user", content: "x" }],
        tools: [],
        executeTool: async () => ({ ok: true })
      })
      if (!out.text) throw new Error("应该有兜底文本")
    } finally {
      global.fetch = realFetch
    }
  })

  console.log("\n结果：" + pass + " 通过，" + fail + " 失败")
  process.exit(fail ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
