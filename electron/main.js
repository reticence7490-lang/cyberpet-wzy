const fs = require("fs")
const path = require("path")
const crypto = require("crypto")
const paths = require("./lib/paths")
const engine = require("./lib/engine")

const {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  screen,
  session,
  protocol,
  shell
} = require("electron")

/* --------------------------- 最早期的日志与兜底 --------------------------- */
// GUI 程序没有控制台。这里必须是「同步写 + 多路径兜底」，
// 因为一旦进程在 app ready 之前就死掉，晚注册的日志一行都留不下。

function logTargets() {
  const list = []
  // 注意顺序：data/ 在应用目录下，本机唯一对 electron 可写的地方
  try {
    list.push(paths.file("app.log"))
  } catch {}
  list.push(path.join(__dirname, "..", "app.log"))
  try {
    list.push(path.join(app.getPath("userData"), "app.log"))
  } catch {}
  return list
}

function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts.join(" ")}`
  try {
    console.log(line)
  } catch {}
  for (const file of logTargets()) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.appendFileSync(file, line + "\n")
      return
    } catch {}
  }
}

function logCrash(tag, err) {
  const text = `[${new Date().toISOString()}] ${tag}: ${(err && err.stack) || err}`
  try {
    fs.appendFileSync(path.join(process.env.APPDATA || process.cwd(), "cyberpet-crash.log"), text + "\n")
  } catch {}
  try {
    log(text)
  } catch {}
}

process.on("uncaughtException", (e) => logCrash("uncaughtException", e))
process.on("unhandledRejection", (e) => logCrash("unhandledRejection", e))

log(
  "boot: main.js 入口",
  `exe=${process.execPath}`,
  `electron=${process.versions.electron}`,
  `node=${process.versions.node}`,
  `argv=${process.argv.slice(1).join(" ")}`,
  `cwd=${process.cwd()}`
)

// 防呆：如果这个进程是被 ELECTRON_RUN_AS_NODE=1 当成纯 Node 跑的，
// require("electron") 只会返回二进制的路径字符串，app / protocol / BrowserWindow 全是 undefined，
// 第 97 行一用就抛 TypeError，进程随即静默退出 —— 表现出来就是「双击后闪一下就没了」。
if (!app || typeof app.getVersion !== "function" || !protocol || !BrowserWindow) {
  log("boot: 致命错误 —— 当前不是 Electron 主进程，app/protocol/BrowserWindow 不可用")
  log("boot: 原因一般是进程继承了环境变量 ELECTRON_RUN_AS_NODE=1")
  log("boot: 解决：用 start-pet.cmd 启动（脚本里已 set \"ELECTRON_RUN_AS_NODE=\" 清空）")
  log("boot: 本进程即将退出 code=1")
  process.exit(1)
}

// 单实例：再次双击时不要叠出第二只宠物。
// 不用 app.requestSingleInstanceLock() —— 它在 Windows 上偶尔会留下“僵尸锁”
// （进程已经被杀干净了，锁还判成 false，导致之后每次启动都直接退出），这里用
// 自己的 PID 锁文件 + 活性检查，异常退出留下的锁会自动被下一个进程接管。
function acquireInstanceLock() {
  let dir
  try {
    dir = paths.dataDir()
  } catch {
    dir = path.join(paths.APP_ROOT, "data")
  }
  const file = path.join(dir, "instance.lock.json")
  const wakeFile = path.join(dir, "wake.request")
  const alive = (pid) => {
    try {
      process.kill(pid, 0)
      return true
    } catch (e) {
      return e && e.code === "EPERM"
    }
  }
  try {
    if (fs.existsSync(file)) {
      const prev = JSON.parse(fs.readFileSync(file, "utf8"))
      if (prev && prev.pid && prev.pid !== process.pid && alive(Number(prev.pid))) {
        // 已有实例在跑：留一张"叫它出来"的条子再退出，由它自己把自己叫到前台
        try {
          fs.mkdirSync(dir, { recursive: true })
          fs.writeFileSync(wakeFile, JSON.stringify({ at: Date.now(), pid: process.pid }))
        } catch {}
        log("boot: 已有实例在运行（pid=" + prev.pid + "），已发送唤醒请求，本进程退出")
        return false
      }
      log("boot: 发现残留锁（pid=" + (prev && prev.pid) + " 已不在），接管")
    }
  } catch {}
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, startedAt: Date.now() }))
  } catch (e) {
    log("boot: 写实例锁失败（忽略）：" + ((e && e.message) || e))
  }
  return file
}

let isQuitting = false
let wakeTimer = null

// 单实例：发现已有实例就退出，但会先留唤醒条子
const instanceLockFile = acquireInstanceLock()
if (!instanceLockFile) process.exit(0)

// 别人再次双击图标时，把已有窗口叫出来（每秒看一眼唤醒条子，成本可以忽略）
function watchWakeRequest() {
  let dir
  try {
    dir = paths.dataDir()
  } catch {
    return null
  }
  const wakeFile = path.join(dir, "wake.request")
  return setInterval(() => {
    try {
      if (!fs.existsSync(wakeFile)) return
      fs.unlinkSync(wakeFile)
      log("lifecycle: 收到唤醒请求")
      if (settingsWin && !settingsWin.isDestroyed()) {
        settingsWin.show()
        settingsWin.moveTop()
      }
      if (mainWin && !mainWin.isDestroyed()) {
        if (!mainWin.isVisible()) mainWin.show()
        mainWin.moveTop()
      } else {
        createWindow()
      }
    } catch (e) {
      logCrash("watchWakeRequest", e)
    }
  }, 1000)
}

let config, persona, llm, tts, asr, tools
try {
  config = require("./lib/config")
  persona = require("./lib/persona")
  llm = require("./lib/llm")
  tts = require("./lib/tts")
  asr = require("./lib/asr")
  tools = require("./lib/tools")
  log("boot: lib 模块加载完成")
} catch (e) {
  logCrash("lib-load", e)
  throw e
}

// 这台机器上 Chromium 的沙箱起不来（火绒 HIPS 之类会拦），不带 --no-sandbox 时
// electron.exe 会在 main.js 执行之前就以 -2147483645 直接退出（表现为「窗口闪一下就没了」）。
// cmd 启动脚本里已经带上了 --no-sandbox，这里再补一层开关。
try {
  app.commandLine.appendSwitch("no-sandbox")
  app.commandLine.appendSwitch("disable-gpu-sandbox")
} catch {}

const isDev = process.env.NODE_ENV === "dev" || process.argv.includes("--dev")

// 安全模式：透明窗口在某些显卡驱动上根本不显示，--debug-opaque 换成不透明窗口，
// --no-gpu 关掉硬件加速（透明窗 + 独显驱动冲突是最常见的「窗口出来但全透明」原因）
const DEBUG_OPAQUE = process.argv.includes("--debug-opaque")
if (process.argv.includes("--no-gpu")) {
  app.disableHardwareAcceleration()
  log("boot: 已关闭硬件加速（--no-gpu）")
}
log("boot: 窗口模式", DEBUG_OPAQUE ? "opaque(安全模式)" : "transparent")

// 页面用自定义 app:// 协议加载。
// 原因：file:// 下 <script type="module"> 会被 CORS 拦掉（origin 是 null），
// 结果是窗口出来但 Vue 根本不挂载 —— 透明窗口就什么都看不见。
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
  }
])

const DIST_DIR = path.join(__dirname, "..", "dist")

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".moc3": "application/octet-stream",
  ".wasm": "application/wasm"
}

function serveApp(request) {
  try {
    const url = new URL(request.url)
    let rel = decodeURIComponent(url.pathname)
    if (!rel || rel === "/") rel = "/index.html"

    const target = path.normalize(path.join(DIST_DIR, rel))
    if (!target.startsWith(DIST_DIR)) {
      return new Response("forbidden", { status: 403 })
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return new Response("not found", { status: 404 })
    }

    const data = fs.readFileSync(target)
    const type = MIME[path.extname(target).toLowerCase()] || "application/octet-stream"
    return new Response(data, {
      headers: { "content-type": type, "access-control-allow-origin": "*" }
    })
  } catch (e) {
    return new Response("error: " + (e && e.message), { status: 500 })
  }
}

// 把渲染层的 console / 加载失败 / 崩溃都记进日志，用户双击运行也能查
function attachWindowLogging(win, tag) {
  const wc = win.webContents
  wc.on("console-message", (...args) => {
    const d = args[1]
    if (d && typeof d === "object" && "message" in d) {
      log(`[${tag}][console:${d.level}] ${d.message} @ ${d.sourceId}:${d.lineNumber}`)
    } else {
      log(`[${tag}][console:${args[1]}] ${args[2]} @ ${args[4]}:${args[3]}`)
    }
  })
  wc.on("did-fail-load", (_e, code, desc, url) => {
    log(`[${tag}][did-fail-load] ${code} ${desc} ${url}`)
  })
  wc.on("render-process-gone", (_e, details) => {
    log(`[${tag}][render-gone] ${JSON.stringify(details)}`)
  })
  wc.on("unresponsive", () => log(`[${tag}][unresponsive]`))
  wc.on("did-finish-load", () => log(`[${tag}][did-finish-load]`))
}

// 自动播放：语音不弹手势限制
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required")

// 调试用：CYBERPET_DEBUG_PORT=9380 打开 CDP，方便脚本驱动界面
if (process.env.CYBERPET_DEBUG_PORT) {
  app.commandLine.appendSwitch("remote-debugging-port", String(process.env.CYBERPET_DEBUG_PORT))
}

let mainWin = null
let settingsWin = null
let tray = null
let currentShortcut = null

let history = [] // [{ role:'user'|'assistant', content, emotion? }]
let chatAbort = null
let chatBusy = false

const pendingConfirms = new Map()
const recentLogs = []

/* ---------------------------------- 持久化 --------------------------------- */

function convPath() {
  return paths.file("conversations.json")
}

function loadHistory() {
  try {
    const json = JSON.parse(fs.readFileSync(convPath(), "utf8"))
    history = Array.isArray(json.messages) ? json.messages : []
  } catch {
    history = []
  }
}

function saveHistory() {
  try {
    const trimmed = history.slice(-60)
    fs.writeFileSync(
      convPath(),
      JSON.stringify({ messages: trimmed, updatedAt: Date.now() }, null, 2),
      "utf8"
    )
  } catch (e) {
    console.error("[history] save failed:", e.message)
  }
}

function pushLog(entry) {
  recentLogs.push({ ...entry, time: Date.now() })
  if (recentLogs.length > 120) recentLogs.shift()
  broadcast("tool:log", recentLogs)
}

/* ---------------------------------- 广播 ---------------------------------- */

function broadcast(channel, payload) {
  for (const win of [mainWin, settingsWin]) {
    if (win && !win.isDestroyed()) {
      try {
        win.webContents.send(channel, payload)
      } catch {}
    }
  }
}

function broadcastConversation() {
  broadcast("conv:update", history)
}

/* --------------------------------- 快捷键 --------------------------------- */

function registerShortcut(shortcut) {
  const previous = currentShortcut
  if (previous) {
    try {
      globalShortcut.unregister(previous)
    } catch {}
  }

  let ok = false
  try {
    ok = globalShortcut.register(shortcut, () => {
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("toggle-recording")
    })
  } catch (e) {
    console.error("[shortcut] register error:", e.message)
  }

  if (ok) {
    currentShortcut = shortcut
  } else {
    console.error("[shortcut] 注册失败:", shortcut)
    if (previous) {
      try {
        globalShortcut.register(previous, () => {
          if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("toggle-recording")
        })
        currentShortcut = previous
      } catch {}
    }
  }
  return ok
}

/* ---------------------------------- 窗口 ---------------------------------- */

function loadPage(win, hash) {
  if (isDev) {
    win.loadURL(`http://localhost:5173${hash || ""}`)
    return
  }
  win.loadURL(`app://local/index.html${hash || ""}`)
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show()
    settingsWin.focus()
    return
  }
  log("openSettings: 创建设置窗口")
  settingsWin = new BrowserWindow({
    width: 500,
    height: 680,
    minWidth: 460,
    minHeight: 560,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: "#1a1a2e",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  })
  settingsWin.setMenu(null)
  loadPage(settingsWin, "#settings")
  attachWindowLogging(settingsWin, "settings")
  settingsWin.once("ready-to-show", () => {
    log("openSettings: 设置窗口 ready-to-show")
  })
  settingsWin.on("close", (e) => {
    if (isQuitting) return
    e.preventDefault()
    settingsWin.hide()
  })
  settingsWin.on("closed", () => {
    settingsWin = null
  })
}

function createTray() {
  const iconPath = path.join(__dirname, "tray-icon.png")
  let icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty()
  if (icon.isEmpty()) {
    icon = nativeImage.createFromBuffer(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHElEQVQ4jWNgYGD4z0AswK4YXzGuYnzFuIoBAJf0D/Ef0hB6AAAAAElFTkSuQmCC",
        "base64"
      )
    )
  }
  tray = new Tray(icon.resize({ width: 16, height: 16 }))
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "打开设置 / 聊天", click: openSettings },
      {
        label: "和她聊两句",
        click: () => {
          openSettings()
        }
      },
      { type: "separator" },
      { label: "退出", click: () => app.quit() }
    ])
  )
  tray.setToolTip("CyberPet")
  tray.on("double-click", openSettings)
}

function createWindow() {
  log("createWindow: 开始建窗口")
  mainWin = new BrowserWindow({
    width: 360,
    height: 520,
    transparent: !DEBUG_OPAQUE,
    frame: false,
    thickFrame: false,
    alwaysOnTop: true,
    resizable: DEBUG_OPAQUE,
    skipTaskbar: !DEBUG_OPAQUE,
    title: "CyberPet",
    focusable: true,
    hasShadow: false,
    show: false,
    backgroundColor: DEBUG_OPAQUE ? "#20202e" : "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  })
  log("createWindow: BrowserWindow 已创建", `id=${mainWin.id}`)

  // 调试用：CYBERPET_POS="x,y"（DIP）可指定初始位置，方便自动化截图/拖拽测试
  const posEnv = String(process.env.CYBERPET_POS || "").trim()
  if (posEnv) {
    const [px, py] = posEnv.split(",").map((v) => Number(v.trim()))
    if (Number.isFinite(px) && Number.isFinite(py)) {
      mainWin.setPosition(Math.round(px), Math.round(py))
      log("createWindow: 按 CYBERPET_POS 定位", posEnv)
    }
  }

  // 等页面渲染好再显示，避免「窗口先白/先空，再变成透明」
  mainWin.once("ready-to-show", () => {
    log("createWindow: ready-to-show，显示窗口")
    if (mainWin && !mainWin.isDestroyed()) {
      if (!mainWin.isVisible()) mainWin.showInactive()
      log(
        "createWindow: 窗口几何",
        JSON.stringify(mainWin.getBounds()),
        `visible=${mainWin.isVisible()}`,
        `transparent=${!DEBUG_OPAQUE}`
      )
    }
  })

  // 兜底：某些驱动下 ready-to-show 不触发，别让窗口永远藏着
  setTimeout(() => {
    if (mainWin && !mainWin.isDestroyed() && !mainWin.isVisible()) {
      log("createWindow: 3s 未触发 ready-to-show，强制显示")
      mainWin.showInactive()
    }
  }, 3000)

  if (process.argv.includes("--devtools")) {
    mainWin.webContents.openDevTools({ mode: "detach" })
  }

  loadPage(mainWin, "")
  attachWindowLogging(mainWin, "pet")

  // 默认整窗鼠标穿透，只有指针落在角色身上时渲染层才通知取消穿透。
  // 注意：click-through 必须在窗口真正 show 之后再应用，否则 Windows 上 WM_MOUSEMOVE
  // 不会转发给渲染层（现象是鼠标划过宠物毫无反应、悬停工具条永远不出现）。
  const applyClickThrough = () => {
    if (process.env.CYBERPET_NO_PASSTHROUGH) return
    if (mainWin && !mainWin.isDestroyed()) {
      try {
        mainWin.setIgnoreMouseEvents(true, { forward: true })
        log("createWindow: 已启用鼠标穿透(forward)")
      } catch (e) {
        log("createWindow: setIgnoreMouseEvents 失败", e && e.message)
      }
    }
  }
  let lastApply = 0
  mainWin.on("show", () => {
    const now = Date.now()
    if (now - lastApply < 500) return
    lastApply = now
    setTimeout(applyClickThrough, 120)
  })

  // 光标轮询：这台机器上 setIgnoreMouseEvents(true,{forward:true}) 并不会把 WM_MOUSEMOVE
  // 转发给渲染层，所以「鼠标划过宠物」「穿透状态下按下拖动」都收不到事件。
  // 改成主进程 33ms 读一次光标，把窗口内相对坐标推给渲染层；是否取消穿透由渲染层决定。
  let cursorTimer = null
  const pumpCursor = () => {
    if (!mainWin || mainWin.isDestroyed() || !mainWin.isVisible()) return
    let pt = null
    try {
      pt = screen.getCursorScreenPoint()
    } catch {
      return
    }
    if (!pt) return
    const b = mainWin.getBounds()
    // 实测：Windows 上 screen.getCursorScreenPoint() 返回的就是 DIP（和 getBounds 同一坐标系），
    // 不能再除 scaleFactor —— 除一次就等于把判定缩小 1.5 倍，命中会飘。
    const cx = pt.x
    const cy = pt.y
    const inside = cx >= b.x && cy >= b.y && cx < b.x + b.width && cy < b.y + b.height
    try {
      mainWin.webContents.send("pet:cursor", {
        inside,
        clientX: Math.round(cx - b.x),
        clientY: Math.round(cy - b.y)
      })
    } catch {
      /* 窗口正在销毁，忽略 */
    }
  }
  cursorTimer = setInterval(pumpCursor, 33)
  mainWin.on("closed", () => {
    if (cursorTimer) clearInterval(cursorTimer)
    cursorTimer = null
  })

  mainWin.setAlwaysOnTop(true, "screen-saver")
  mainWin.setVisibleOnAllWorkspaces(true)
  mainWin.setMenu(null)
  mainWin.on("page-title-updated", (e) => e.preventDefault())

  mainWin.on("resize", () => {
    if (!mainWin || mainWin.isDestroyed()) return
    const b = mainWin.getBounds()
    log(`pet window resize -> ${b.width}x${b.height} @ ${b.x},${b.y}`)
  })

  // Windows 透明窗 + 置顶 的已知闪烁问题，保留这些补丁
  const keepTransparent = () => {
    if (!DEBUG_OPAQUE && process.platform === "win32" && mainWin && !mainWin.isDestroyed()) {
      mainWin.setBackgroundColor("#00000000")
    }
  }
  mainWin.on("focus", keepTransparent)
  mainWin.on("blur", keepTransparent)
  mainWin.on("show", keepTransparent)

  const cfg = config.get()
  try {
    registerShortcut(cfg.shortcut || "Ctrl+Alt+L")
    log("createWindow: 快捷键已注册", cfg.shortcut || "Ctrl+Alt+L")
  } catch (e) {
    logCrash("registerShortcut", e)
  }
  try {
    createTray()
    log("createWindow: 托盘已创建")
  } catch (e) {
    logCrash("createTray", e)
  }
  log("createWindow: 完成")
}

/* ------------------------------- 聊天主链路 -------------------------------- */

function buildMessages(cfg) {
  const turns = Math.max(2, Math.min(40, cfg.llm.historyTurns ?? 12))
  const recent = history.filter((m) => m.role === "user" || m.role === "assistant").slice(-turns)
  return [
    { role: "system", content: persona.buildSystemPrompt(cfg) },
    ...recent.map((m) => ({ role: m.role, content: m.content }))
  ]
}

async function askConfirm(payload) {
  const target = settingsWin && !settingsWin.isDestroyed() && settingsWin.isVisible()
    ? settingsWin
    : mainWin
  if (!target || target.isDestroyed()) return false

  const id = crypto.randomUUID()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (pendingConfirms.has(id)) {
        pendingConfirms.delete(id)
        resolve(false)
      }
    }, 90000)

    pendingConfirms.set(id, (approved) => {
      clearTimeout(timer)
      pendingConfirms.delete(id)
      resolve(approved)
    })

    try {
      target.show()
      if (target === mainWin) {
        mainWin.setFocusable(true)
      }
    } catch {}
    target.webContents.send("tool:confirm", { id, ...payload })
  })
}

function releasePetFocus() {
  try {
    if (mainWin && !mainWin.isDestroyed()) mainWin.setFocusable(false)
  } catch {}
}

ipcMain.on("tool:reply", (_event, { id, approved }) => {
  const resolve = pendingConfirms.get(id)
  if (resolve) resolve(Boolean(approved))
  releasePetFocus()
})

ipcMain.handle("chat:send", async (_event, { text }) => {
  const cfg = config.get()
  const input = String(text || "").trim()
  if (!input) return { ok: false, error: "空消息" }
  if (chatBusy) return { ok: false, error: "上一条还在说呢，等一下" }

  chatBusy = true
  chatAbort = new AbortController()

  history.push({ role: "user", content: input })
  saveHistory()
  broadcastConversation()

  const messages = buildMessages(cfg)
  const toolsUsed = []
  let lastDelta = 0

  try {
    const { text: rawText } = await llm.runAgent({
      cfg,
      messages,
      tools: tools.TOOL_DEFS,
      signal: chatAbort.signal,
      onDelta: (accumulated) => {
        const now = Date.now()
        if (now - lastDelta < 60) return
        lastDelta = now
        broadcast("chat:delta", { text: accumulated })
      },
      onToolStart: (name, args) => {
        toolsUsed.push(name)
        broadcast("chat:tool", { phase: "start", name, args })
        pushLog({ kind: "tool", name, args, status: "running" })
      },
      onToolResult: (name, result) => {
        broadcast("chat:tool", { phase: "end", name, result })
        pushLog({
          kind: "tool",
          name,
          status: result?.ok ? "ok" : "fail",
          message: result?.ok ? result.path || result.action || "完成" : result?.error || "失败"
        })
      },
      executeTool: (name, args) =>
        tools.execute(name, args, { cfg, confirm: askConfirm })
    })

    const { emotion, text: cleanText } = persona.parseEmotion(rawText)
    const finalText = cleanText || "……我刚才走神了，你再说一遍？"

    history.push({ role: "assistant", content: (emotion ? `[情绪:${emotion}]` : "") + finalText, emotion })
    saveHistory()
    broadcastConversation()
    broadcast("chat:done", { text: finalText, emotion, tools: toolsUsed })

    return { ok: true, text: finalText, emotion, tools: toolsUsed }
  } catch (e) {
    const aborted = e?.name === "AbortError" || /已取消/.test(e?.message || "")
    if (aborted) return { ok: false, aborted: true, error: "已取消" }

    // 失败也留一条气泡，别让界面干等
    const msg = e?.message || String(e)
    broadcast("chat:error", { message: msg })
    return { ok: false, error: msg }
  } finally {
    chatBusy = false
    chatAbort = null
  }
})

ipcMain.on("chat:abort", () => {
  try {
    chatAbort?.abort()
  } catch {}
})

/* ----------------------------------- IPC ---------------------------------- */

ipcMain.handle("app:info", () => ({
  version: app.getVersion(),
  configPath: config.configPath(),
  convPath: convPath(),
  isDev,
  platform: process.platform
}))

ipcMain.handle("cfg:get", () => config.publicConfig())

ipcMain.handle("cfg:update", (_event, patch) => {
  const next = config.update(patch)
  // 人设改名等变化要同步到两个窗口
  broadcast("cfg:update", config.publicConfig())
  return { ok: true, cfg: config.publicConfig() }
})

ipcMain.handle("cfg:set-api-key", (_event, key) => {
  const trimmed = String(key || "").trim()
  config.update({ llm: { apiKey: trimmed } })
  tts.clearCache()
  broadcast("cfg:update", config.publicConfig())
  return { ok: true, cfg: config.publicConfig() }
})

ipcMain.handle("cfg:test", async () => {
  const cfg = config.get()
  return await llm.testConnection(cfg)
})

ipcMain.handle("cfg:voices", async () => await tts.listVoices())

ipcMain.handle("tts:speak", async (_event, { text }) => {
  const cfg = config.get()
  if (!cfg.tts.enabled) return { ok: false, error: "语音已关闭" }
  try {
    const result = await tts.synthesize(text, cfg)
    return { ok: true, ...result }
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
})

ipcMain.handle("asr:recognize", async (_event, arrayBuffer) => {
  const cfg = config.get()
  if (!cfg.asr.enabled) return { ok: false, error: "语音输入已关闭" }
  try {
    const buf = Buffer.from(arrayBuffer)
    const result = await asr.recognize(buf, { language: cfg.asr.language })
    return { ok: true, ...result }
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
})

ipcMain.on("conv:get", (event) => {
  event.returnValue = history
})

ipcMain.handle("conv:clear", () => {
  history = []
  saveHistory()
  broadcastConversation()
  return { ok: true }
})

ipcMain.handle("conv:logs", () => recentLogs)

ipcMain.on("close-window", () => {
  globalShortcut.unregisterAll()
  app.quit()
})

ipcMain.on("open-settings", () => openSettings())

ipcMain.on("resize-pet-window", (event, w, h) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) return
  const cw = Math.round(w)
  const chh = Math.round(h)
  if (!Number.isFinite(cw) || !Number.isFinite(chh) || cw < 200 || chh < 200) return
  petSize.w = cw
  petSize.h = chh
  const b = win.getBounds()
  // 尺寸没变就什么都不做：Windows 对无边框透明窗的重复 setBounds 会把宽高各 +1px
  if (b.width === cw && b.height === chh) return
  log(`resize-pet-window <- ${cw}x${chh}`)
  win.setBounds({ width: cw, height: chh })
})

// 鼠标穿透：宠物窗口只有在指着她本体时才接收点击，其余区域让给桌面
ipcMain.on("pet:ignore-mouse", (event, ignore) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || win.isDestroyed()) return
  if (process.env.CYBERPET_NO_PASSTHROUGH) {
    win.setIgnoreMouseEvents(false)
    return
  }
  if (ignore) win.setIgnoreMouseEvents(true, { forward: true })
  else win.setIgnoreMouseEvents(false)
  log(`pet:ignore-mouse ${ignore ? "true(穿透)" : "false(可点)"}`)
})

// 打开输入框时把焦点抢过来，否则打不了字
ipcMain.on("pet:focus", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || win.isDestroyed()) return
  try {
    win.setFocusable(true)
    win.focus()
  } catch {}
})

// 拖拽窗口：由主进程用「系统真实光标位置」定位，渲染层只报抓取点。
//
// 为什么不用渲染层的 screenX：Chromium 里 e.screenX = 窗口原点 + 窗口内坐标，
// 窗口一动这个值就跟着跳，拿它做锚点/增量都会变成正反馈（窗口越拖越飞，也就是
// "人物跑了、按钮还停在原地"）。改成主进程 8ms 读一次 getCursorScreenPoint，
// 让「抓取点」永远贴在光标下面 —— 天然自纠正，丢帧、掉速都不会漂。
let dragState = null

// 宠物窗口的设计尺寸（CSS px == DIP）。拖拽时始终回填这个尺寸，
// 避免 Windows 对无边框透明窗每次都把宽高各 +1px 越拖越大。
const petSize = { w: 360, h: 520 }

function cursorDip() {
  let pt = null
  try {
    pt = screen.getCursorScreenPoint()
  } catch {
    return null
  }
  if (!pt) return null
  // 这个 API 在 Windows 上返回的就是 DIP，直接拿去和 getBounds() 比较
  return { x: pt.x, y: pt.y }
}

function stopDragLoop() {
  if (dragState && dragState.timer) clearInterval(dragState.timer)
  dragState = null
}

ipcMain.on("pet:drag", (event, payload) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || win.isDestroyed()) return
  const phase = payload && payload.phase

  if (phase === "end") {
    if (dragState) log(`pet:drag end @ ${dragState.lastX},${dragState.lastY}`)
    stopDragLoop()
    return
  }
  if (phase !== "start") return

  // 抓取点 = 按下时鼠标在窗口内的位置（CSS px）
  const gx = Number(payload.clientX)
  const gy = Number(payload.clientY)
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return

  stopDragLoop()
  const b = win.getBounds()
  log(`pet:drag start 抓取点=(${gx},${gy}) 窗口=${b.x},${b.y} ${b.width}x${b.height}`)
  // Windows 上对无边框透明窗反复 setPosition 会触发 frame 重算，窗口每帧长 1px；
  // 这里用 setBounds 显式带上尺寸，拖拽永远改不掉窗口大小。
  const state = { gx, gy, bw: petSize.w, bh: petSize.h, lastX: null, lastY: null, idle: 0, timer: null }
  dragState = state
  const apply = () => {
    if (!dragState || dragState !== state) return
    if (!win || win.isDestroyed()) {
      stopDragLoop()
      return
    }
    const c = cursorDip()
    if (!c) return
    if (c.x === state.lastX && c.y === state.lastY) state.idle++
    else state.idle = 0
    state.lastX = c.x
    state.lastY = c.y
    const nx = Math.round(c.x - state.gx)
    const ny = Math.round(c.y - state.gy)
    const cb = win.getBounds()
    // 只在位置真的变了时才写；尺寸每帧都显式回填设计值，
    // 但不用尺寸做比较 —— 否则 Windows 的 ±1px 校正是会让它每帧都重设、越拖越大。
    if (nx !== cb.x || ny !== cb.y) {
      win.setBounds({ x: nx, y: ny, width: state.bw, height: state.bh })
    }
    // 光标 3 秒没动也没有收到 end（多半是鼠标在窗口外松开了）→ 收尾
    if (state.idle > 375) stopDragLoop()
  }
  apply()
  state.timer = setInterval(apply, 8)
})

// 旧接口保留（外部调用/兜底），但改用锚点语义：x/y 视为屏幕坐标
ipcMain.on("move-window", (event, x, y) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) return
  const [wx, wy] = win.getPosition()
  win.setPosition(Math.round(wx + x), Math.round(wy + y))
})

ipcMain.handle("get-cursor-state", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  return {
    cursor: screen.getCursorScreenPoint(),
    bounds: win ? win.getBounds() : null
  }
})

ipcMain.on("get-shortcut", (event) => {
  event.returnValue = config.get().shortcut || "Ctrl+Alt+L"
})

ipcMain.on("set-shortcut", (event, newShortcut) => {
  if (registerShortcut(newShortcut)) {
    config.update({ shortcut: newShortcut })
    event.sender.send("shortcut-updated", newShortcut)
  } else {
    event.sender.send("shortcut-update-failed", currentShortcut || "Ctrl+Alt+L")
  }
})

ipcMain.handle("files:open-root", async () => {
  const cfg = config.get()
  try {
    tools.ensureRoot(cfg.files.root)
  } catch (e) {
    return { ok: false, error: `工作区建不出来（${cfg.files.root}）：${e.message}` }
  }
  const err = await shell.openPath(cfg.files.root)
  return { ok: !err, error: err || "", path: cfg.files.root }
})

/* --------------------------------- 生命周期 -------------------------------- */

app.whenReady().then(() => {
  log("=== app ready ===", `electron ${process.versions.electron}`, `argv ${process.argv.slice(1).join(" ")}`)
  log(`paths: data=${paths.dataDir()} config=${config.configPath()}`)
  loadHistory()

  // 工作区先建好，免得她第一次用文件工具就报 EPERM
  try {
    const ws = config.get().files.root
    tools.ensureRoot(ws)
    log(`workspace ready: ${ws}`)
  } catch (e) {
    log(`workspace 建不出来: ${e.message}`)
  }

  // 注册 app:// 协议（dist 静态资源）
  try {
    protocol.handle("app", serveApp)
    log("app ready: app:// 协议已注册")
  } catch (e) {
    logCrash("protocol.handle", e)
  }

  // 允许麦克风（语音输入要用）
  try {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === "media" || permission === "audioCapture")
    })
  } catch (e) {
    logCrash("permissionHandler", e)
  }

  try {
    createWindow()
  } catch (e) {
    logCrash("createWindow", e)
  }

  // 第一次跑（还没填 Key）就把设置窗口打开，别让人对着宠物发呆
  try {
    const cfg0 = config.get()
    const forceSettings = process.argv.includes("--settings")
    if (forceSettings || (!cfg0.llm.apiKey && !process.argv.includes("--no-settings"))) {
      setTimeout(() => {
        try {
          log("app ready: 打开设置窗口（还没填 Key）")
          openSettings()
        } catch (e) {
          logCrash("openSettings", e)
        }
      }, 700)
    }
  } catch (e) {
    logCrash("first-run-settings", e)
  }

  wakeTimer = watchWakeRequest()

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  // 已经有一只宠物在跑的时候，再次双击只会把它叫出来，不会再叠一只
  app.on("second-instance", () => {
    log("lifecycle: second-instance —— 唤醒已有窗口")
    try {
      if (mainWin && !mainWin.isDestroyed()) mainWin.showInactive()
      else createWindow()
    } catch (e) {
      logCrash("second-instance", e)
    }
  })
})

app.on("window-all-closed", () => {
  log("lifecycle: window-all-closed")
  if (process.platform !== "darwin") app.quit()
})

app.on("before-quit", () => {
  isQuitting = true
  log("lifecycle: before-quit")
})

app.on("will-quit", () => {
  isQuitting = true
  if (wakeTimer) clearInterval(wakeTimer)
  globalShortcut.unregisterAll()
  // 让外部语音引擎收工，别留在后台
  try {
    engine.shutdown()
  } catch {}
  try {
    if (instanceLockFile) fs.unlinkSync(instanceLockFile)
  } catch {}
})
