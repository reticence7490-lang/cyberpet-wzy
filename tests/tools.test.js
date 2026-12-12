// 文件工具沙箱单测：确认卡、越界拦截、写盘/读回/搜索/移动
// 跑法：tests\run-tests.cmd（或 set ELECTRON_RUN_AS_NODE=1 && node_modules\electron\dist\electron.exe tests\tools.test.js）
const path = require("path")
const fs = require("fs")

const tools = require(path.join(__dirname, "..", "electron", "lib", "tools.js"))

let pass = 0
let fail = 0

async function check(name, fn) {
  try {
    await fn()
    pass++
    console.log("  ok   " + name)
  } catch (e) {
    fail++
    console.log("  FAIL " + name + " -> " + (e && e.message))
  }
}

function eq(actual, expected, label) {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a !== b) throw new Error((label || "") + " expected " + b + " got " + a)
}

const TMP = path.join(__dirname, "_tmp")
const ROOT = path.join(TMP, "petroot")
const OUTSIDE = path.join(TMP, "outside-secret.txt")
fs.rmSync(TMP, { recursive: true, force: true })

const cfg = {
  files: { root: ROOT, allowWrite: true, requireConfirm: true }
}

const confirmed = []
const confirmYes = async (req) => {
  confirmed.push(req)
  return true
}
const confirmNo = async (req) => {
  confirmed.push(req)
  return false
}

const call = (name, args, confirm) =>
  tools.execute(name, args, { cfg, confirm: confirm || confirmYes })

async function main() {
  await check("ensureRoot 建目录", () => {
    const r = tools.ensureRoot(ROOT)
    if (!fs.existsSync(r)) throw new Error("目录没建出来")
  })

  await check("write_file 触发确认并落盘", async () => {
    confirmed.length = 0
    const r = await call("write_file", { path: "笔记.txt", content: "第一行" })
    if (!r.ok) throw new Error("失败: " + JSON.stringify(r))
    eq(confirmed.length, 1, "确认次数")
    if (!confirmed[0].title.includes("写文件")) throw new Error("确认标题不对: " + confirmed[0].title)
    eq(fs.readFileSync(path.join(ROOT, "笔记.txt"), "utf8"), "第一行")
  })

  await check("read_file 读回", async () => {
    const r = await call("read_file", { path: "笔记.txt" })
    if (!r.ok) throw new Error("失败: " + JSON.stringify(r))
    if (!JSON.stringify(r).includes("第一行")) throw new Error("内容不对: " + JSON.stringify(r))
  })

  await check("append_file 追加", async () => {
    const r = await call("append_file", { path: "笔记.txt", content: "\n第二行" })
    if (!r.ok) throw new Error("失败: " + JSON.stringify(r))
    eq(fs.readFileSync(path.join(ROOT, "笔记.txt"), "utf8"), "第一行\n第二行")
  })

  await check("make_dir + list_dir", async () => {
    const d = await call("make_dir", { path: "子目录" })
    if (!d.ok) throw new Error("建目录失败: " + JSON.stringify(d))
    const r = await call("list_dir", { path: "." })
    if (!r.ok) throw new Error("列目录失败: " + JSON.stringify(r))
    const s = JSON.stringify(r)
    if (!s.includes("子目录")) throw new Error("没列到子目录: " + s)
    if (!s.includes("笔记.txt")) throw new Error("没列到文件: " + s)
  })

  await check("search_files 搜内容", async () => {
    const r = await call("search_files", { query: "第二行" })
    if (!r.ok) throw new Error("搜失败: " + JSON.stringify(r))
    if (!JSON.stringify(r).includes("笔记.txt")) throw new Error("没搜到: " + JSON.stringify(r))
  })

  await check("move_path 改名", async () => {
    const r = await call("move_path", { from: "笔记.txt", to: "子目录/笔记.txt" })
    if (!r.ok) throw new Error("失败: " + JSON.stringify(r))
    if (fs.existsSync(path.join(ROOT, "笔记.txt"))) throw new Error("源还在")
    if (!fs.existsSync(path.join(ROOT, "子目录", "笔记.txt"))) throw new Error("目标不存在")
  })

  await check("越界 ../ 被拒", async () => {
    const r = await call("read_file", { path: "../evil.txt" })
    if (r.ok) throw new Error("越界居然成功了")
    if (!String(r.error).includes("越界")) throw new Error("错误信息不对: " + r.error)
  })

  await check("绝对路径越界被拒", async () => {
    fs.writeFileSync(OUTSIDE, "secret")
    const r = await call("read_file", { path: OUTSIDE })
    if (r.ok) throw new Error("绝对路径越界成功了")
    if (!String(r.error).includes("越界")) throw new Error("错误信息不对: " + r.error)
  })

  await check("主人拒绝时不落盘", async () => {
    const r = await call("write_file", { path: "拒绝.txt", content: "不该存在" }, confirmNo)
    if (r.ok) throw new Error("拒绝了还成功")
    if (!String(r.error).includes("拒绝")) throw new Error("错误信息不对: " + r.error)
    if (fs.existsSync(path.join(ROOT, "拒绝.txt"))) throw new Error("文件被创建了")
  })

  await check("关闭写入权限后 write 被拒", async () => {
    const cfg2 = { files: { root: ROOT, allowWrite: false, requireConfirm: true } }
    const r = await tools.execute("write_file", { path: "x.txt", content: "x" }, { cfg: cfg2, confirm: confirmYes })
    if (r.ok) throw new Error("应该被拒")
    if (!String(r.error).includes("写入权限")) throw new Error("错误信息不对: " + r.error)
  })

  await check("未知工具返回错误而不是抛", async () => {
    const r = await call("rm_rf", {})
    if (r.ok) throw new Error("不该成功")
    if (!String(r.error).includes("没有这个工具")) throw new Error("错误信息不对: " + r.error)
  })

  await check("read_file 大文件被拒", async () => {
    const big = path.join(ROOT, "big.txt")
    fs.writeFileSync(big, "x".repeat(3 * 1024 * 1024))
    const r = await call("read_file", { path: "big.txt" })
    if (r.ok) throw new Error("应该被拒")
    if (!String(r.error).includes("太大")) throw new Error("错误信息不对: " + r.error)
  })

  await check("cleanForSpeech 去掉情绪标签与表情", () => {
    const tts = require(path.join(__dirname, "..", "electron", "lib", "tts.js"))
    const out = tts.cleanForSpeech("[情绪:开心]你好呀😊～ **加粗** #标题")
    if (out.includes("情绪")) throw new Error("情绪标签没去掉: " + out)
    if (out.includes("😊")) throw new Error("表情没去掉: " + out)
    if (!out.includes("你好呀")) throw new Error("正文丢了: " + out)
  })

  fs.rmSync(TMP, { recursive: true, force: true })
  console.log("\n结果：" + pass + " 通过，" + fail + " 失败")
  process.exit(fail ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
