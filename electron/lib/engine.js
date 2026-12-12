/**
 * 外部语音引擎客户端。
 *
 * 为什么要有这个：在部分机器上（例如装了火绒）electron.exe 及其子进程被策略
 * 限制，既写不了 %TEMP% / %APPDATA%，也访问不了 Windows 语音栈，于是
 * `powershell -File tts-sapi.ps1` 会报「系统未安装该语音或当前安全设置不可用」。
 * 由启动脚本（start-pet.cmd）拉起的 PowerShell 进程不受这个限制，所以在
 * `<data>/engine` 里用文件队列与它通信：写 job-<id>.json，等 job-<id>.result.json。
 */
const fs = require("fs")
const path = require("path")
const crypto = require("crypto")
const paths = require("./paths")

const ALIVE_MAX_AGE_MS = 20000

function engineDir() {
  return path.join(paths.dataDir(), "engine")
}

function alivePath() {
  return path.join(engineDir(), "alive.txt")
}

/** 引擎是否在跑（心跳文件足够新） */
function isAlive(maxAgeMs = ALIVE_MAX_AGE_MS) {
  try {
    const st = fs.statSync(alivePath())
    return Date.now() - st.mtimeMs < maxAgeMs
  } catch {
    return false
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 提交一个任务并等结果
 * @param {object} spec 任务内容（kind 必填）
 * @param {number} timeoutMs 超时
 */
async function call(spec, timeoutMs = 12000) {
  const dir = engineDir()
  fs.mkdirSync(dir, { recursive: true })
  const id = crypto.randomBytes(6).toString("hex")
  const jobPath = path.join(dir, `job-${id}.json`)
  const partPath = `${jobPath}.part`
  const resultPath = path.join(dir, `job-${id}.result.json`)

  fs.writeFileSync(partPath, JSON.stringify({ id, ...spec }), "utf8")
  fs.renameSync(partPath, jobPath)

  const started = Date.now()
  try {
    while (Date.now() - started < timeoutMs) {
      if (fs.existsSync(resultPath)) {
        let raw = ""
        try {
          raw = fs.readFileSync(resultPath, "utf8")
        } catch {
          raw = ""
        }
        const json = parseJson(raw)
        if (!json) {
          await delay(30)
          continue
        }
        if (json.ok) return json
        throw new Error(json.error || "语音引擎返回失败")
      }
      await delay(40)
    }
    throw new Error("语音引擎没有响应（耗时过长）")
  } finally {
    for (const f of [jobPath, partPath, resultPath]) {
      try {
        fs.unlinkSync(f)
      } catch {}
    }
  }
}

function parseJson(raw) {
  const text = String(raw || "").replace(/^\uFEFF/, "").trim()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** 读引擎写下的小文本文件（去掉 BOM） */
function readTextFile(file) {
  try {
    return fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")
  } catch {
    return ""
  }
}

/** 退出时让引擎收工 */
function shutdown() {
  try {
    fs.mkdirSync(engineDir(), { recursive: true })
    fs.writeFileSync(path.join(engineDir(), "stop.flag"), new Date().toISOString(), "utf8")
  } catch {}
}

module.exports = { engineDir, isAlive, call, readTextFile, shutdown }
