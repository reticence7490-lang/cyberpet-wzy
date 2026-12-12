const fs = require("fs")
const path = require("path")
const { shell } = require("electron")

const MAX_READ_CHARS = 20000
const MAX_LIST_ITEMS = 200
const MAX_SEARCH_HITS = 40
const TEXT_EXT = new Set([
  ".txt", ".md", ".json", ".js", ".ts", ".vue", ".css", ".html", ".py",
  ".java", ".c", ".cpp", ".h", ".yml", ".yaml", ".ini", ".log", ".csv", ".bat", ".ps1"
])

const TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "list_dir",
      description: "列出工作目录（或其中某个子目录）里的文件和文件夹",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对工作根目录的路径，留空表示根目录" }
        }
      }
    }
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "读取一个文本文件的内容",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对工作根目录的文件路径" }
        },
        required: ["path"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "写入文本文件，文件不存在会自动创建，存在则覆盖。此操作会请主人确认",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对工作根目录的文件路径" },
          content: { type: "string", description: "要写入的完整文本内容" }
        },
        required: ["path", "content"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "append_file",
      description: "在文件末尾追加文本，文件不存在会自动创建",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: { type: "string" }
        },
        required: ["path", "content"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "make_dir",
      description: "创建一个文件夹",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对工作根目录的文件夹路径" }
        },
        required: ["path"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "move_path",
      description: "移动或重命名文件/文件夹",
      parameters: {
        type: "object",
        properties: {
          from: { type: "string" },
          to: { type: "string" }
        },
        required: ["from", "to"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "delete_path",
      description: "删除文件或文件夹（进回收站，可恢复）。此操作会请主人确认",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" }
        },
        required: ["path"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "search_files",
      description: "在工作目录里按关键词搜索文件名和文本内容",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "关键词" },
          path: { type: "string", description: "搜索起始子目录，默认根目录" }
        },
        required: ["query"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "open_path",
      description: "用系统默认程序打开文件，或用资源管理器打开文件夹",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" }
        },
        required: ["path"]
      }
    }
  }
]

const WRITE_TOOLS = new Set(["write_file", "append_file", "make_dir", "move_path", "delete_path"])

/** 工作根目录，不存在就建 */
function ensureRoot(root) {
  fs.mkdirSync(root, { recursive: true })
  return fs.realpathSync(root)
}

/**
 * 把相对路径解析成绝对路径，并保证它没有越出工作根目录。
 * 同时用 realpath 检查真实路径，防止通过软链接跳出沙箱。
 */
function resolveInside(root, relPath) {
  const realRoot = ensureRoot(root)
  const raw = String(relPath || "").trim()
  const target = path.resolve(realRoot, raw)

  const rel = path.relative(realRoot, target)
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`路径越界：只能在工作目录内操作（${realRoot}）`)
  }

  // 找到最深的一层已存在的祖先，做真实路径校验
  let probe = target
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe)
    if (parent === probe) break
    probe = parent
  }
  const realProbe = fs.realpathSync(probe)
  const relProbe = path.relative(realRoot, realProbe)
  if (relProbe.startsWith("..") || path.isAbsolute(relProbe)) {
    throw new Error("路径越界：解析后的真实路径不在工作目录内")
  }

  return target
}

function relativeTo(root, absPath) {
  try {
    return path.relative(ensureRoot(root), absPath) || "."
  } catch {
    return absPath
  }
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

function listDir(root, relPath) {
  const dir = resolveInside(root, relPath)
  if (!fs.existsSync(dir)) throw new Error(`目录不存在：${relPath || "."}`)
  const stat = fs.statSync(dir)
  if (!stat.isDirectory()) throw new Error(`不是文件夹：${relPath}`)

  const entries = fs.readdirSync(dir, { withFileTypes: true }).slice(0, MAX_LIST_ITEMS)
  const items = entries.map((entry) => {
    const full = path.join(dir, entry.name)
    let size = 0
    try {
      size = fs.statSync(full).size
    } catch {}
    return {
      name: entry.name,
      type: entry.isDirectory() ? "dir" : "file",
      size: entry.isDirectory() ? "-" : formatSize(size)
    }
  })

  return {
    ok: true,
    dir: relativeTo(root, dir),
    count: items.length,
    items
  }
}

function readFile(root, relPath) {
  const file = resolveInside(root, relPath)
  if (!fs.existsSync(file)) throw new Error(`文件不存在：${relPath}`)
  const stat = fs.statSync(file)
  if (stat.isDirectory()) throw new Error(`这是个文件夹，不是文件：${relPath}`)
  if (stat.size > 2 * 1024 * 1024) throw new Error("文件太大（超过 2MB），先别读了")

  const text = fs.readFileSync(file, "utf8")
  const truncated = text.length > MAX_READ_CHARS
  return {
    ok: true,
    path: relativeTo(root, file),
    truncated,
    content: truncated ? text.slice(0, MAX_READ_CHARS) : text
  }
}

function writeFile(root, relPath, content, append) {
  const file = resolveInside(root, relPath)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (append) fs.appendFileSync(file, String(content ?? ""), "utf8")
  else fs.writeFileSync(file, String(content ?? ""), "utf8")
  const stat = fs.statSync(file)
  return {
    ok: true,
    path: relativeTo(root, file),
    action: append ? "appended" : "written",
    size: formatSize(stat.size)
  }
}

function makeDir(root, relPath) {
  const dir = resolveInside(root, relPath)
  fs.mkdirSync(dir, { recursive: true })
  return { ok: true, path: relativeTo(root, dir), action: "created" }
}

function movePath(root, from, to) {
  const src = resolveInside(root, from)
  const dst = resolveInside(root, to)
  if (!fs.existsSync(src)) throw new Error(`源不存在：${from}`)
  if (fs.existsSync(dst)) throw new Error(`目标已存在，先删掉或换个名字：${to}`)
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.renameSync(src, dst)
  return { ok: true, from: relativeTo(root, src), to: relativeTo(root, dst) }
}

async function deletePath(root, relPath) {
  const target = resolveInside(root, relPath)
  if (target === ensureRoot(root)) throw new Error("不能删除工作目录本身")
  if (!fs.existsSync(target)) throw new Error(`不存在：${relPath}`)
  // 进回收站，可恢复
  await shell.trashItem(target)
  return { ok: true, path: relativeTo(root, target), action: "moved_to_recycle_bin" }
}

function walk(dir, out, depth) {
  if (depth > 6 || out.length >= MAX_SEARCH_HITS * 4) return
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (out.length >= MAX_SEARCH_HITS * 4) return
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push({ path: full, type: "dir" })
      walk(full, out, depth + 1)
    } else {
      out.push({ path: full, type: "file" })
    }
  }
}

function searchFiles(root, query, relPath) {
  const start = resolveInside(root, relPath)
  const needle = String(query || "").toLowerCase()
  if (!needle) throw new Error("搜索关键词是空的")

  const all = []
  walk(start, all, 0)

  const hits = []
  for (const item of all) {
    if (hits.length >= MAX_SEARCH_HITS) break
    const rel = relativeTo(root, item.path)
    if (item.path.toLowerCase().includes(needle)) {
      hits.push({ path: rel, type: item.type, match: "文件名" })
      continue
    }
    if (item.type !== "file") continue
    if (!TEXT_EXT.has(path.extname(item.path).toLowerCase())) continue
    let text = ""
    try {
      const stat = fs.statSync(item.path)
      if (stat.size > 512 * 1024) continue
      text = fs.readFileSync(item.path, "utf8")
    } catch {
      continue
    }
    const lower = text.toLowerCase()
    const idx = lower.indexOf(needle)
    if (idx < 0) continue
    const startIdx = Math.max(0, idx - 30)
    hits.push({
      path: rel,
      type: "file",
      match: text.slice(startIdx, idx + needle.length + 60).replace(/\s+/g, " ")
    })
  }

  return { ok: true, query, hits, scanned: all.length }
}

async function openPath(root, relPath) {
  const target = resolveInside(root, relPath)
  if (!fs.existsSync(target)) throw new Error(`不存在：${relPath}`)
  const err = await shell.openPath(target)
  if (err) throw new Error(err)
  return { ok: true, path: relativeTo(root, target), action: "opened" }
}

/**
 * 执行一个工具调用
 * @param {string} name
 * @param {object} args
 * @param {{ cfg: object, confirm: Function }} ctx
 */
async function execute(name, args, ctx) {
  const cfg = ctx.cfg
  const root = cfg.files.root

  if (!TOOL_DEFS.some((t) => t.function.name === name)) {
    return { ok: false, error: `没有这个工具：${name}` }
  }

  const a = args || {}

  if (WRITE_TOOLS.has(name) && cfg.files.allowWrite === false) {
    return { ok: false, error: "主人关闭了文件写入权限，只能读取" }
  }

  // 敏感操作先问主人
  if (WRITE_TOOLS.has(name) && cfg.files.requireConfirm !== false) {
    const detail = describeWrite(name, a, root)
    const approved = await ctx.confirm({
      title: detail.title,
      detail: detail.body,
      risk: name === "delete_path" ? "high" : "normal"
    })
    if (!approved) return { ok: false, error: "主人拒绝了这次操作，不要重试，问问他想要什么" }
  }

  switch (name) {
    case "list_dir":
      return safe(() => listDir(root, a.path))
    case "read_file":
      return safe(() => readFile(root, a.path))
    case "write_file":
      return safe(() => writeFile(root, a.path, a.content, false))
    case "append_file":
      return safe(() => writeFile(root, a.path, a.content, true))
    case "make_dir":
      return safe(() => makeDir(root, a.path))
    case "move_path":
      return safe(() => movePath(root, a.from, a.to))
    case "delete_path":
      return await safeAsync(() => deletePath(root, a.path))
    case "search_files":
      return safe(() => searchFiles(root, a.query, a.path))
    case "open_path":
      return await safeAsync(() => openPath(root, a.path))
    default:
      return { ok: false, error: `未实现的工具：${name}` }
  }
}

/** 同步工具的统一错误出口：把异常变成模型能读懂的结果 */
function safe(fn) {
  try {
    return fn()
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
}

async function safeAsync(fn) {
  try {
    return await fn()
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
}

function describeWrite(name, args, root) {
  const abs = (p) => {
    try {
      return path.join(ensureRoot(root), String(p || ""))
    } catch {
      return String(p || "")
    }
  }
  switch (name) {
    case "write_file": {
      const preview = String(args.content ?? "")
      return {
        title: "要在你的电脑上写文件",
        body:
          `路径：${abs(args.path)}\n` +
          `大小：${preview.length} 字符\n\n` +
          `内容预览：\n${preview.slice(0, 300)}${preview.length > 300 ? "\n…" : ""}`
      }
    }
    case "append_file":
      return {
        title: "要往文件末尾追加内容",
        body: `路径：${abs(args.path)}\n\n追加内容：\n${String(args.content ?? "").slice(0, 300)}`
      }
    case "make_dir":
      return { title: "要新建文件夹", body: `路径：${abs(args.path)}` }
    case "move_path":
      return {
        title: "要移动/重命名",
        body: `从：${abs(args.from)}\n到：${abs(args.to)}`
      }
    case "delete_path":
      return {
        title: "要删除文件（进回收站）",
        body: `路径：${abs(args.path)}\n\n删除后可以在回收站还原。`
      }
    default:
      return { title: "要修改文件", body: JSON.stringify(args).slice(0, 300) }
  }
}

module.exports = { TOOL_DEFS, execute, resolveInside, ensureRoot }
