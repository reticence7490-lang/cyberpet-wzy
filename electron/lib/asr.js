const { app } = require("electron")
const { spawn } = require("child_process")
const crypto = require("crypto")
const fs = require("fs")
const path = require("path")
const paths = require("./paths")
const engine = require("./engine")

const ASR_SCRIPT = path.join(__dirname, "..", "scripts", "asr-sapi.ps1")

// 不能用 app.getPath("temp")：这台机器上 electron 写 %TEMP% 会 EPERM
function tmpDir() {
  return paths.tmpDir("asr")
}

function runPowerShell(args, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", ...args],
      { windowsHide: true }
    )
    let stderr = ""
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {}
      reject(new Error("语音识别超时"))
    }, timeoutMs)
    child.stderr.on("data", (d) => (stderr += d.toString()))
    child.on("error", (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(stderr.trim() || `识别进程退出码 ${code}`))
    })
  })
}

/** 判断是否是合法的 16k/8k 单声道 PCM WAV 头 */
function isPcmWav(buf) {
  if (buf.length < 44) return false
  if (buf.toString("ascii", 0, 4) !== "RIFF") return false
  if (buf.toString("ascii", 8, 12) !== "WAVE") return false
  const format = buf.readUInt16LE(20)
  const channels = buf.readUInt16LE(22)
  const sampleRate = buf.readUInt32LE(24)
  return format === 1 && channels === 1 && (sampleRate === 16000 || sampleRate === 8000)
}

/**
 * 用本机 Windows 语音识别引擎离线转写一段 16k 单声道 WAV
 * @param {Buffer} wavBuffer
 * @param {{ language?: string }} options
 */
async function recognize(wavBuffer, options = {}) {
  if (!wavBuffer || !wavBuffer.length) throw new Error("录音是空的")
  if (!isPcmWav(wavBuffer)) {
    throw new Error("录音格式不支持（需要 16kHz 单声道 PCM）")
  }

  const dir = tmpDir()
  const id = crypto.randomBytes(8).toString("hex")
  const wavFile = path.join(dir, `${id}.wav`)
  const outFile = path.join(dir, `${id}.txt`)
  fs.writeFileSync(wavFile, wavBuffer)

  // 优先交给外部语音引擎（本机 electron 进程用不了 Windows 语音栈）
  if (engine.isAlive()) {
    try {
      await engine.call(
        { kind: "asr", wav: wavFile, lang: options.language || "zh-CN", out: outFile },
        25000
      )
      const text = engine.readTextFile(outFile).trim()
      return { text, empty: !text }
    } finally {
      for (const f of [wavFile, outFile]) {
        try {
          fs.unlinkSync(f)
        } catch {}
      }
    }
  }

  try {
    await runPowerShell([
      "-File",
      ASR_SCRIPT,
      "-WavFile",
      wavFile,
      "-OutFile",
      outFile,
      "-Lang",
      options.language || "zh-CN"
    ])
    const text = fs.existsSync(outFile)
      ? fs.readFileSync(outFile, "utf8").trim()
      : ""
    return { text, empty: !text }
  } finally {
    for (const f of [wavFile, outFile]) {
      try {
        fs.unlinkSync(f)
      } catch {}
    }
  }
}

module.exports = { recognize, isPcmWav }
