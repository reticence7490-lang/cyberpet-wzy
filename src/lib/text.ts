/** 文本处理：朗读断句、清洗、情绪标签剥离 */

const STRONG_BREAK = /[。！？；!?;\n]/
const SOFT_BREAK = /[，、,.]/

/** 去掉不该被念出来的东西 */
export function cleanForSpeech(text: string): string {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]*)\*\*/g, "$1")
    .replace(/[*#>_~]/g, "")
    .replace(/【[^】]*】/g, "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

/** 把一句回复切成适合逐段合成的短句（每段 8~40 字） */
export function splitForSpeech(text: string, maxLen = 38): string[] {
  const clean = cleanForSpeech(text)
  if (!clean) return []

  const clauses: string[] = []
  let buf = ""
  for (const ch of clean) {
    buf += ch
    if (STRONG_BREAK.test(ch)) {
      if (buf.trim()) clauses.push(buf.trim())
      buf = ""
    }
  }
  if (buf.trim()) clauses.push(buf.trim())

  // 太长的再按逗号/长度切
  const segments: string[] = []
  for (const clause of clauses) {
    if (clause.length <= maxLen) {
      segments.push(clause)
      continue
    }
    let rest = clause
    while (rest.length > maxLen) {
      let cut = -1
      for (let i = maxLen; i >= 6; i--) {
        if (SOFT_BREAK.test(rest[i - 1])) {
          cut = i
          break
        }
      }
      if (cut < 0) cut = maxLen
      segments.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (rest) segments.push(rest)
  }

  return segments.filter((s) => s.length > 0)
}

/** 从流式累积文本里抽出完整句子，返回 [可念的句子, 剩余未完成部分] */
export function drainCompleteSentences(buffer: string): [string[], string] {
  const out: string[] = []
  let rest = buffer
  let idx = -1
  while ((idx = rest.search(STRONG_BREAK)) >= 0) {
    const piece = rest.slice(0, idx + 1).trim()
    if (piece) out.push(piece)
    rest = rest.slice(idx + 1)
  }
  // 没标点但已经很长了，也先念出去
  if (rest.length >= 42) {
    const cut = rest.search(SOFT_BREAK)
    const at = cut > 0 ? cut + 1 : 38
    out.push(rest.slice(0, at).trim())
    rest = rest.slice(at)
  }
  return [out, rest]
}

/** 剥离开头可能残留的情绪标签（后端一般已经剥过，这里兜底） */
export function stripEmotionTag(text: string): string {
  return String(text || "")
    .replace(/^\s*[\[【]\s*(情绪|心情)?\s*[:：]?\s*[^\]】]{0,6}\s*[\]】]/, "")
    .trim()
}

/** 估算一句话展示多久（毫秒） */
export function bubbleDuration(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length
  const latin = (text.match(/[a-zA-Z0-9]/g) || []).length
  return Math.max(1800, Math.min(9000, cjk * 190 + latin * 55))
}
