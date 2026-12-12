const { app } = require("electron")
const { spawn } = require("child_process")
const crypto = require("crypto")
const fs = require("fs")
const path = require("path")
const paths = require("./paths")
const engine = require("./engine")

const SCRIPTS_DIR = path.join(__dirname, "..", "scripts")
const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4"
const WIN_EPOCH = 11644473600

let cache = new Map()
const CACHE_LIMIT = 80

// 注意：不能用 app.getPath("temp") —— 这台机器上 electron 写 %TEMP% 会 EPERM
function tmpDir() {
  return paths.tmpDir("tts")
}

/** 朗读前清一遍：去掉 Markdown 残留、括号音效、情绪标签、表情符号、多余空白 */
function cleanForSpeech(text) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]*)\*\*/g, "$1")
    .replace(/[*#>_~]/g, "")
    .replace(/【[^】]*】/g, "")
    .replace(/\[[^\]]{0,16}\]/g, "") // [情绪:开心] 这类标签别念出来
    .replace(/\([^)]*\)/g, "")
    .replace(/（[^）]*）/g, "")
    .replace(
      /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu,
      ""
    )
    .replace(/\s+/g, " ")
    .trim()
}

function runPowerShell(args, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", ...args],
      { windowsHide: true }
    )
    let stderr = ""
    let stdout = ""
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {}
      reject(new Error("语音引擎超时"))
    }, timeoutMs)

    child.stdout.on("data", (d) => (stdout += d.toString()))
    child.stderr.on("data", (d) => (stderr += d.toString()))
    child.on("error", (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      if (code === 0) resolve({ stdout, stderr })
      else reject(new Error(stderr.trim() || `powershell 退出码 ${code}`))
    })
  })
}

/**
 * 离线：Windows SAPI（Huihui），支持 SSML 调音调/语速
 * 优先交给外部语音引擎（不受 electron 进程限制），没有引擎时再自己起 PowerShell。
 */
async function synthesizeSapi(text, cfg) {
  const voice = cfg.tts.voice || "Microsoft Huihui Desktop"
  const pitch = Number(cfg.tts.pitch ?? 18)
  const rate = Number(cfg.tts.rate ?? 8)

  if (engine.isAlive()) {
    const engineOut = path.join(tmpDir(), `${crypto.randomBytes(8).toString("hex")}.wav`)
    try {
      await engine.call(
        { kind: "tts", text, voice, pitch, rate, lang: "zh-CN", out: engineOut },
        15000
      )
      const audio = fs.readFileSync(engineOut)
      if (!audio.length) throw new Error("合成的音频是空的")
      return { base64: audio.toString("base64"), mime: "audio/wav", provider: "sapi" }
    } finally {
      try {
        fs.unlinkSync(engineOut)
      } catch {}
    }
  }

  const dir = tmpDir()
  const id = crypto.randomBytes(8).toString("hex")
  const textFile = path.join(dir, `${id}.txt`)
  const wavFile = path.join(dir, `${id}.wav`)
  fs.writeFileSync(textFile, text, "utf8")

  try {
    await runPowerShell([
      "-File",
      path.join(SCRIPTS_DIR, "tts-sapi.ps1"),
      "-TextFile",
      textFile,
      "-OutFile",
      wavFile,
      "-Voice",
      cfg.tts.voice || "Microsoft Huihui Desktop",
      "-Pitch",
      String(cfg.tts.pitch ?? 18),
      "-Rate",
      String(cfg.tts.rate ?? 8)
    ])

    const buf = fs.readFileSync(wavFile)
    if (!buf.length) throw new Error("合成的音频是空的")
    return { base64: buf.toString("base64"), mime: "audio/wav", provider: "sapi" }
  } finally {
    for (const f of [textFile, wavFile]) {
      try {
        fs.unlinkSync(f)
      } catch {}
    }
  }
}

function secMsGec() {
  let ticks = Date.now() / 1000 + WIN_EPOCH
  ticks -= ticks % 300
  ticks *= 1e7
  return crypto
    .createHash("sha256")
    .update(`${Math.round(ticks)}${TRUSTED_CLIENT_TOKEN}`, "ascii")
    .digest("hex")
    .toUpperCase()
}

function escapeXml(s) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/**
 * 联网：微软 Edge 朗读配音（音质好，但接口鉴权收紧，可能返回 403）
 * 失败时由调用方降级到 sapi。
 */
function synthesizeEdge(text, cfg, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const voice = cfg.tts.edgeVoice || "zh-CN-XiaoxiaoNeural"
    const url =
      "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1" +
      `?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
      `&Sec-MS-GEC=${secMsGec()}` +
      "&Sec-MS-GEC-Version=1-130.0.2849.68" +
      `&ConnectionId=${crypto.randomUUID().replace(/-/g, "")}`

    let ws
    try {
      ws = new WebSocket(url)
    } catch (e) {
      reject(e)
      return
    }

    const chunks = []
    let settled = false
    const done = (fn, arg) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        ws.close()
      } catch {}
      fn(arg)
    }
    const timer = setTimeout(() => done(reject, new Error("Edge TTS 超时")), timeoutMs)

    ws.onopen = () => {
      const ts = new Date().toISOString()
      ws.send(
        `X-Timestamp:${ts}\r\n` +
          "Content-Type:application/json; charset=utf-8\r\n" +
          "Path:speech.config\r\n\r\n" +
          JSON.stringify({
            context: {
              synthesis: {
                audio: {
                  metadataoptions: {
                    sentenceBoundaryEnabled: "false",
                    wordBoundaryEnabled: "false"
                  },
                  outputFormat: "audio-24khz-48kbitrate-mono-mp3"
                }
              }
            }
          })
      )
      const rate = Number(cfg.tts.rate ?? 0)
      const pitch = Number(cfg.tts.pitch ?? 0)
      const ssml =
        "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'>" +
        `<voice name='${voice}'><prosody rate='${rate >= 0 ? "+" : ""}${rate}%' ` +
        `pitch='${pitch >= 0 ? "+" : ""}${pitch}%'>${escapeXml(text)}</prosody></voice></speak>`
      ws.send(
        `X-RequestId:${crypto.randomUUID().replace(/-/g, "")}\r\n` +
          "Content-Type:application/ssml+xml\r\n" +
          `X-Timestamp:${ts}\r\n` +
          "Path:ssml\r\n\r\n" +
          ssml
      )
    }

    ws.onmessage = (ev) => {
      const data = ev.data
      if (typeof data === "string") {
        if (data.includes("Path:turn.end")) {
          const buf = Buffer.concat(chunks)
          if (!buf.length) done(reject, new Error("Edge TTS 没有返回音频"))
          else done(resolve, { base64: buf.toString("base64"), mime: "audio/mpeg", provider: "edge" })
        }
        return
      }
      const buf = Buffer.from(data)
      const headerLen = buf.readUInt16BE(0)
      const header = buf.subarray(2, 2 + headerLen).toString("utf8")
      if (header.includes("Path:audio")) chunks.push(buf.subarray(2 + headerLen))
    }

    ws.onerror = () => done(reject, new Error("Edge TTS 连接失败（可能被鉴权拒绝）"))
    ws.onclose = (e) => {
      if (!settled) done(reject, new Error(`Edge TTS 连接关闭 ${e.code}`))
    }
  })
}

/**
 * 合成一段语音，返回 { base64, mime, provider }
 * provider 顺序：配置的 provider → 另一个作为兜底
 */
async function synthesize(rawText, cfg) {
  const text = cleanForSpeech(rawText)
  if (!text) throw new Error("没有可朗读的内容")

  const limit = Math.max(40, Math.min(400, cfg.tts.maxChars ?? 160))
  const clipped = text.length > limit ? text.slice(0, limit) : text

  const order =
    cfg.tts.provider === "edge" ? ["edge", "sapi"] : ["sapi", "edge"]

  const cacheKey = [
    order.join(">"),
    cfg.tts.voice,
    cfg.tts.edgeVoice,
    cfg.tts.pitch,
    cfg.tts.rate,
    clipped
  ].join("|")

  if (cache.has(cacheKey)) return cache.get(cacheKey)

  let lastError = null
  const errors = []
  for (const provider of order) {
    try {
      const result =
        provider === "edge"
          ? await synthesizeEdge(clipped, cfg)
          : await synthesizeSapi(clipped, cfg)
      if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value)
      cache.set(cacheKey, result)
      return result
    } catch (e) {
      lastError = e
      errors.push(`${provider === "edge" ? "Edge TTS" : "本地 SAPI"}：${e.message}`)
      console.warn(`[tts] ${provider} 失败：`, e.message)
    }
  }
  // 两条路都失败时把两边的真实原因都带出去，别只报最后一个
  const detail = errors.join("；") || (lastError && lastError.message) || "语音合成失败"
  const hint = engine.isAlive()
    ? ""
    : "（语音引擎没在运行：请用 start-pet.cmd 或桌面快捷方式启动）"
  throw new Error(detail + hint)
}

/** 列出本机可用的离线音色 */
async function listVoices() {
  // 优先问外部引擎（本机 electron 自己枚举音色会被系统策略挡住）
  if (engine.isAlive()) {
    try {
      const outFile = path.join(tmpDir(), `${crypto.randomBytes(8).toString("hex")}.txt`)
      try {
        await engine.call({ kind: "voices", out: outFile }, 10000)
        return engine
          .readTextFile(outFile)
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
      } finally {
        try {
          fs.unlinkSync(outFile)
        } catch {}
      }
    } catch {
      // 落到下面的直连方案
    }
  }
  try {
    const { stdout } = await runPowerShell([
      "-File",
      path.join(SCRIPTS_DIR, "list-voices.ps1")
    ])
    return stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

function clearCache() {
  cache = new Map()
}

module.exports = { synthesize, cleanForSpeech, listVoices, clearCache }
