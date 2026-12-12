const fs = require("fs")
const path = require("path")

/**
 * 数据目录解析（本机有个坑：这台机器的安全软件禁止 electron.exe 写
 * %APPDATA%、%LOCALAPPDATA%、%TEMP% 和 Documents —— 直接 EPERM，
 * 连临时文件都落不下，于是 TTS 失败、配置存不上、工作区建不出来）。
 *
 * 所以顺序是：优先放应用自己的目录（便携、可备份、一定可写），
 * 打包到 Program Files 之类不可写的位置时再退到 LOCALAPPDATA。
 */

const APP_ROOT = path.join(__dirname, "..", "..")

function ensure(dir) {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function canWrite(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const probe = path.join(dir, ".write-probe")
    fs.writeFileSync(probe, "ok")
    fs.unlinkSync(probe)
    return true
  } catch {
    return false
  }
}

let cachedData = null

function dataDir() {
  if (cachedData) return cachedData
  // 测试/便携场景可以强制指定数据目录
  const override = String(process.env.CYBERPET_DATA_DIR || "").trim()
  if (override) {
    cachedData = ensure(override)
    return cachedData
  }
  const candidates = [
    path.join(APP_ROOT, "data"),
    path.join(process.env.LOCALAPPDATA || APP_ROOT, "CyberPet", "data"),
    path.join(APP_ROOT, "..", "cyberpet-data")
  ]
  for (const dir of candidates) {
    if (canWrite(dir)) {
      cachedData = dir
      return dir
    }
  }
  cachedData = ensure(path.join(APP_ROOT, "data"))
  return cachedData
}

function file(name) {
  return path.join(dataDir(), name)
}

function tmpDir(name) {
  return ensure(path.join(dataDir(), "tmp", name))
}

/** 工作区：她管理文件的默认地盘，放在应用旁边（这台机器上 Documents 写不进去） */
function defaultWorkspace() {
  return path.join(APP_ROOT, "工作区")
}

module.exports = {
  APP_ROOT,
  dataDir,
  file,
  tmpDir,
  defaultWorkspace,
  ensure,
  canWrite
}
