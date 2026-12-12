// 启动冒烟测试：用假的 electron 模块把 main.js 的启动流程跑一遍
// 目的：在没有 GUI 的环境里也能发现「一启动就崩」的问题（未定义函数、属性拼错等）
const fs = require("fs")
const path = require("path")
const Module = require("module")

const SANDBOX = path.join(__dirname, "_tmp", "userdata")
fs.rmSync(path.join(__dirname, "_tmp"), { recursive: true, force: true })
fs.mkdirSync(SANDBOX, { recursive: true })
// 数据目录（配置、日志、工作区）也拉进沙箱，别写到项目自己的 data/ 里
process.env.CYBERPET_DATA_DIR = SANDBOX

let pass = 0
let fail = 0
let skipped = 0
function ok(name) {
  pass++
  console.log("  ok   " + name)
}
function bad(name, err) {
  fail++
  console.log("  FAIL " + name + " -> " + (err && err.message))
}
// 依赖 dist/ 的检查：没构建过就跳过，别让 CI 在 build 之前误报
function skip(name) {
  skipped++
  console.log("  skip " + name + "（还没构建 dist/）")
}
const DIST_INDEX = path.join(__dirname, "..", "dist", "index.html")

// 从 index.html 里抠出 ./assets/xxx.js 这种相对路径
function assetOf(html, dir) {
  const marker = "./" + dir + "/"
  const i = html.indexOf(marker)
  if (i < 0) return "index.html"
  const rest = html.slice(i + marker.length)
  const stop = rest.search(/["'\s>]/)
  return dir + "/" + (stop < 0 ? rest : rest.slice(0, stop))
}

/* ----------------------------- 假 electron ----------------------------- */

const calls = []
function rec(name) {
  calls.push(name)
}

let appProtocolHandler = null

function stub(name) {
  const fn = function () {}
  const store = {}
  return new Proxy(fn, {
    get(_t, prop) {
      if (prop === "then" || prop === "catch" || prop === "finally") return undefined
      if (prop === "__stubName") return name
      if (prop === Symbol.toPrimitive) return () => "[" + name + "]"
      if (!(prop in store)) store[prop] = stub(name + "." + String(prop))
      return store[prop]
    },
    set(_t, prop, v) {
      store[prop] = v
      return true
    },
    apply() {
      rec(name + "()")
      return stub(name + "()")
    },
    construct() {
      rec("new " + name)
      return stub("new " + name)
    },
    has() {
      return true
    }
  })
}

const mock = {
  app: Object.assign(stub("app"), {
    whenReady: () => Promise.resolve(),
    getPath: (name) => {
      rec("app.getPath:" + name)
      if (name === "userData") return SANDBOX
      return path.join(SANDBOX, name)
    },
    getVersion: () => "1.0.0",
    getName: () => "cyberpet",
    quit: () => rec("app.quit"),
    requestSingleInstanceLock: () => true
  }),
  BrowserWindow: stub("BrowserWindow"),
  ipcMain: stub("ipcMain"),
  globalShortcut: Object.assign(stub("globalShortcut"), {
    register: (accelerator, cb) => {
      rec("globalShortcut.register " + accelerator)
      return true
    },
    unregisterAll: () => rec("globalShortcut.unregisterAll")
  }),
  Tray: stub("Tray"),
  Menu: stub("Menu"),
  nativeImage: Object.assign(stub("nativeImage"), {
    createEmpty: () => ({ isEmpty: () => true, resize: () => ({}) }),
    createFromPath: () => ({ isEmpty: () => true, resize: () => ({}) }),
    createFromBuffer: () => ({ isEmpty: () => true, resize: () => ({}) })
  }),
  screen: Object.assign(stub("screen"), {
    getCursorScreenPoint: () => ({ x: 100, y: 100 }),
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } })
  }),
  session: Object.assign(stub("session"), {
    defaultSession: Object.assign(stub("defaultSession"), { setPermissionRequestHandler: () => {} })
  }),
  shell: stub("shell"),
  dialog: stub("dialog"),
  protocol: Object.assign(stub("protocol"), {
    registerSchemesAsPrivileged: (list) => {
      rec("protocol.registerSchemesAsPrivileged " + list.map((x) => x.scheme).join(","))
      return true
    },
    handle: (scheme, handler) => {
      rec("protocol.handle " + scheme)
      if (scheme === "app") appProtocolHandler = handler
    }
  })
}

// 让 require("electron") 拿到 mock
const MOCK_ID = "\0mock-electron"
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === "electron") return MOCK_ID
  return origResolve.call(this, request, ...rest)
}
require.cache[MOCK_ID] = {
  id: MOCK_ID,
  filename: MOCK_ID,
  loaded: true,
  exports: mock,
  children: [],
  paths: []
}

/* -------------------------------- 跑起来 -------------------------------- */

async function main() {
  const before = new Set(fs.readdirSync(SANDBOX))

  await (async () => {
    require(path.join(__dirname, "..", "electron", "main.js"))
  })().then(
    () => ok("main.js 顶层加载"),
    (e) => bad("main.js 顶层加载", e)
  )

  // 等 whenReady 的 then 回调跑完
  await new Promise((r) => setTimeout(r, 300))

  const crash = path.join(SANDBOX, "..", "..", "..", "cyberpet-crash.log")
  const appLog = path.join(SANDBOX, "app.log")

  if (fs.existsSync(appLog)) {
    const text = fs.readFileSync(appLog, "utf8")
    if (text.includes("app ready")) ok("启动流程走通（日志有 app ready）")
    else bad("启动流程走通", new Error("app.log 里没有 app ready：\n" + text.slice(0, 500)))

    if (/uncaught|Error|error:/.test(text)) {
      bad("启动无异常", new Error(text.slice(0, 800)))
    } else {
      ok("启动无异常")
    }
  } else {
    bad("启动日志", new Error("没有生成 app.log，说明 whenReady 之前就挂了"))
  }

  if (fs.existsSync(crash)) {
    bad("无崩溃记录", new Error(fs.readFileSync(crash, "utf8").slice(0, 800)))
  } else {
    ok("无崩溃记录")
  }

  // 关键初始化是否被调用
  const joined = calls.join("\n")
  const expect = [
    ["BrowserWindow 被创建", "new BrowserWindow"],
    ["托盘图标被创建", "new Tray"],
    ["注册了全局快捷键", "globalShortcut.register"]
  ]
  for (const [label, needle] of expect) {
    if (joined.includes(needle)) ok(label)
    else bad(label, new Error("没看到调用 " + needle))
  }

  // app:// 协议：注册了吗、能吐 index.html 吗、能挡住目录穿越吗
  if (joined.includes("protocol.registerSchemesAsPrivileged app")) ok("注册了 app:// 协议")
  else bad("注册了 app:// 协议", new Error("没有 registerSchemesAsPrivileged"))

  if (typeof appProtocolHandler === "function") {
    ok("protocol.handle 已接管 app://")
    if (!fs.existsSync(DIST_INDEX)) {
      skip("app:// 能返回 index.html")
      skip("app:// 的 JS 返回正确 MIME")
    } else {
      try {
        const res = await appProtocolHandler(new Request("app://local/index.html"))
        const body = await res.text()
        if (res.status === 200 && body.includes("CyberPet")) ok("app:// 能返回 index.html")
        else bad("app:// 能返回 index.html", new Error("status=" + res.status + " head=" + body.slice(0, 80)))

        const js = await appProtocolHandler(new Request("app://local/" + assetOf(body, "assets")))
        if (js.headers.get("content-type").includes("javascript")) ok("app:// 的 JS 返回正确 MIME")
        else bad("app:// 的 JS 返回正确 MIME", new Error(js.headers.get("content-type")))
      } catch (e) {
        bad("app:// 能返回 index.html", e)
      }
    }

    try {
      const evil = await appProtocolHandler(new Request("app://local/../../package.json"))
      if (evil.status === 403 || evil.status === 404) ok("app:// 挡住目录穿越")
      else bad("app:// 挡住目录穿越", new Error("status=" + evil.status))
    } catch (e) {
      // Request 在构造时就抛也算挡住
      ok("app:// 挡住目录穿越")
    }
  } else {
    bad("protocol.handle 已接管 app://", new Error("没有拿到 handler"))
  }

  // preload 必须存在，否则页面拿不到 ipc
  const preload = path.join(__dirname, "..", "electron", "preload.js")
  if (fs.existsSync(preload) && fs.readFileSync(preload, "utf8").includes("exposeInMainWorld")) {
    ok("preload.js 存在并暴露 IPC")
  } else {
    bad("preload.js 存在并暴露 IPC", new Error("缺 electron/preload.js"))
  }

  console.log("\n结果：" + pass + " 通过，" + fail + " 失败" + (skipped ? "，" + skipped + " 跳过（未构建）" : ""))
  process.exit(fail ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
