/** 情绪 → 表情 / 配色 */

export const EMOTIONS = ["开心", "得意", "赞许", "好奇", "害羞", "难过", "无语", "尴尬", "生气"] as const
export type Emotion = (typeof EMOTIONS)[number]

const EXPRESSION_MAP: Record<string, number> = {
  开心: 8, // 8perfect
  得意: 5, // 5game
  赞许: 7, // 7good
  好奇: 4, // 4StarEye
  害羞: 6, // 6miss
  难过: 3, // 3cry
  无语: 2, // 2line
  尴尬: 1, // 1sweat
  生气: 2
}

const COLORS: Record<string, string> = {
  开心: "#ffd76e",
  得意: "#ffb84d",
  赞许: "#8ee88e",
  好奇: "#8fd3ff",
  害羞: "#ff9fd0",
  难过: "#9fb4ff",
  无语: "#b9c2cc",
  尴尬: "#ffc48a",
  生气: "#ff8a8a"
}

/** 当前模型有多少个表情（MousseJiu1.0 有 8 个） */
export const AVAILABLE_EXPRESSIONS = 8

export function expressionFor(emotion: string): string {
  const idx = EXPRESSION_MAP[emotion]
  if (!idx || idx > AVAILABLE_EXPRESSIONS) return ""
  return `expression${idx}`
}

export function colorFor(emotion: string): string {
  return COLORS[emotion] || "#8fd3ff"
}

/** 模型没给标签时，按标点语气猜一个 */
export function guessEmotion(text: string): string {
  const t = String(text || "")
  if (/[!！]{2,}|哈哈|太好|好耶|喜欢/.test(t)) return "开心"
  if (/[?？]$|[吗呢吧]\s*$/.test(t)) return "好奇"
  if (/对不起|抱歉|呜呜|难过|委屈/.test(t)) return "难过"
  if (/哼|讨厌|不理你/.test(t)) return "生气"
  if (/嘿嘿|厉害吧|当然/.test(t)) return "得意"
  if (/不好意思|害羞|别看我/.test(t)) return "害羞"
  if (/\.\.\.|……|无语/.test(t)) return "无语"
  return ""
}
