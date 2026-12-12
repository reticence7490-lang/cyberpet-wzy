const { app } = require("electron")
const fs = require("fs")
const path = require("path")
const paths = require("./paths")

const PET_NAME = "小九"

function configPath() {
  return paths.file("cyberpet-config.json")
}

/** 老版本把配置写在 userData 里；能读到就搬一次过来 */
function migrateLegacy() {
  try {
    const target = configPath()
    if (fs.existsSync(target)) return
    const legacy = path.join(app.getPath("userData"), "cyberpet-config.json")
    if (legacy !== target && fs.existsSync(legacy)) {
      fs.copyFileSync(legacy, target)
    }
  } catch {
    /* 读不到就算了 */
  }
}

function defaultConfig() {
  return {
    version: 2,
    shortcut: "Ctrl+Alt+L",
    pet: {
      name: PET_NAME,
      // MousseJiu1.0 是唯一自带完整 LipSync 参数 + 8 个表情的模型
      model: "MousseJiu1.0",
      modelFile: "moussejiu1.model3.json",
      scale: 0 // 0 = 按窗口自动适配
    },
    llm: {
      baseURL: "https://api.moonshot.cn/v1",
      apiKey: "",
      model: "kimi-k3.1-pro-highspeed",
      reasoningEffort: "low",
      maxToolRounds: 4,
      historyTurns: 12,
      systemPrompt: ""
    },
    tts: {
      enabled: true,
      // sapi = 离线（已验证可用）| edge = 联网微软配音（可能 403，实验性）
      provider: "sapi",
      voice: "Microsoft Huihui Desktop",
      edgeVoice: "zh-CN-XiaoxiaoNeural",
      pitch: 18,
      rate: 8,
      volume: 1,
      maxChars: 160
    },
    asr: {
      enabled: true,
      language: "zh-CN"
    },
    files: {
      // 默认工作区放在应用旁边：这台机器上 Documents 对 electron 是只读的（EPERM）
      root: paths.defaultWorkspace(),
      allowWrite: true,
      requireConfirm: true
    },
    ui: {
      showBubble: true,
      quickChat: true
    }
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v)
}

function deepMerge(base, patch) {
  const out = Array.isArray(base) ? base.slice() : { ...base }
  if (!isPlainObject(patch)) return out
  for (const key of Object.keys(patch)) {
    const pv = patch[key]
    if (isPlainObject(pv) && isPlainObject(out[key])) out[key] = deepMerge(out[key], pv)
    else if (pv !== undefined) out[key] = pv
  }
  return out
}

let cache = null

function load() {
  if (cache) return cache
  migrateLegacy()
  const defaults = defaultConfig()
  let stored = {}
  try {
    stored = JSON.parse(fs.readFileSync(configPath(), "utf8"))
  } catch {
    stored = {}
  }
  // 老版本配置里只有 shortcut 字段，deepMerge 会自动兼容
  cache = deepMerge(defaults, stored || {})
  // 老配置指向 Documents\桌宠工作区（本机写不进去）→ 自动改到应用旁边的工作区
  const root = cache.files && cache.files.root
  if (root && !paths.canWrite(root) && root !== defaults.files.root) {
    cache.files.root = defaults.files.root
  }
  if (!paths.canWrite(cache.files.root)) {
    cache.files.root = defaults.files.root
    paths.ensure(cache.files.root)
  }
  return cache
}

function save() {
  const cfg = load()
  try {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true })
    fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2), "utf8")
  } catch (e) {
    console.error("[config] save failed:", e.message)
  }
  return cfg
}

function get() {
  return load()
}

function update(patch) {
  cache = deepMerge(load(), patch || {})
  return save()
}

/**
 * 返回给渲染进程的安全副本：apiKey 打码，但要带上 hasKey 标记
 */
function publicConfig() {
  const cfg = load()
  const copy = JSON.parse(JSON.stringify(cfg))
  const key = cfg.llm.apiKey || ""
  copy.llm.hasKey = key.length > 0
  copy.llm.apiKey = key ? `${key.slice(0, 4)}****${key.slice(-4)}` : ""
  return copy
}

function rawApiKey() {
  return (load().llm.apiKey || "").trim()
}

module.exports = {
  configPath,
  defaultConfig,
  get,
  update,
  save,
  publicConfig,
  rawApiKey,
  deepMerge
}
