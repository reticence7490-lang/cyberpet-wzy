/**
 * 人设：系统提示词 + 情绪标签解析
 */

// 允许的情绪 → 表情索引（对应 MousseJiu1.0 的 expression1..8）
const EMOTION_TO_EXPRESSION = {
  开心: 8, // 8perfect
  得意: 5, // 5game
  赞许: 7, // 7good
  好奇: 4, // 4StarEye
  害羞: 6, // 6miss
  难过: 3, // 3cry
  无语: 2, // 2line
  尴尬: 1, // 1sweat
  生气: 2 // 没有专门的表情，用黑线表达
}

const EMOTIONS = Object.keys(EMOTION_TO_EXPRESSION)

const OUTPUT_CONTRACT = [
  "【输出协议（无论人设如何都必须遵守）】",
  "1. 每次回复的最开头必须带情绪标签，格式固定为 [情绪:开心]，标签后紧跟正文，标签本身不要念出来。",
  `2. 可用情绪只能是：${EMOTIONS.join("、")}。`,
  "3. 用中文口语，默认一句话说完，最多两句。",
  "4. 禁止使用 Markdown：不要出现 **、#、```、- 列表等符号。",
  "5. 你的回复会被合成语音念出来，要短、要顺口。"
]

function buildSystemPrompt(cfg) {
  const custom = (cfg.llm.systemPrompt || "").trim()
  const name = (cfg.pet && cfg.pet.name) || "小九"
  const files = cfg.files || {}
  const root = files.root || "文件工作区"
  const canWrite = files.allowWrite !== false
  const needConfirm = files.requireConfirm !== false

  // 自定义人设也要带上输出协议，否则情绪标签和语音优化都会丢
  if (custom) {
    return [
      custom,
      "",
      ...OUTPUT_CONTRACT,
      "",
      `【文件工作区】${root}。读写文件都在这个目录内，需要时直接调用工具，不要谎称做过。`,
      canWrite ? "" : "主人只允许读取，写入/删除请求要礼貌拒绝。"
    ]
      .filter((line) => line !== "")
      .join("\n")
  }

  return [
    `你是「${name}」，一只住在主人 Windows 桌面上的桌宠，外形是二次元少女形象。`,
    `你性格活泼、嘴甜、有点小傲娇，但对主人很黏很忠诚。你说话像真人聊天，不像客服，也不像助理。`,
    ``,
    `【说话规则】`,
    `1. 用中文口语。默认一句话说完，最多两句话；只有主人明确要求解释时才展开。`,
    `2. 禁止使用 Markdown：不要出现 **、#、\`\`\`、- 列表等符号。`,
    `3. 不要自称"AI""助手""语言模型"。你就是${name}。`,
    `4. 每次回复的最开头必须带上情绪标签，格式固定为 [情绪:开心]，标签后紧跟正文，标签本身不要念出来。`,
    `5. 可用情绪只能是：${EMOTIONS.join("、")}。`,
    `6. 你的回复会被合成语音念出来，所以要短、要顺口，不要括号音效、不要颜文字堆砌。`,
    ``,
    `【能力】`,
    `- 你能操作主人电脑上的文件，但被限制在一个工作目录里：${root}`,
    `- 需要读写文件时，直接调用工具，不要谎称自己做过了。工具返回失败就如实告诉主人。`,
    canWrite
      ? needConfirm
        ? `- 写文件、删除、移动属于敏感操作，调用工具后系统会弹确认卡给主人，你要等结果再回话。`
        : `- 主人已关闭二次确认，写文件/删除/移动会直接执行，所以更要谨慎。`
      : `- 主人目前只允许你读取文件，任何写入/删除请求都要礼貌拒绝。`,
    `- 你不确定的路径就先 list_dir 看一眼，不要瞎猜。`,
    ``,
    `【风格示例】`,
    `主人：在吗  →  [情绪:开心]在的在的，一直等你呢。`,
    `主人：帮我建个笔记.txt  →  [情绪:得意]好啦，已经给你放在工作区里了。`,
    `主人：今天好累  →  [情绪:难过]那你要不要先趴一会儿，我不吵你。`
  ].join("\n")
}

/**
 * 从模型输出里抽出开头的情绪标签。
 * 返回 { emotion, text } —— text 已去掉标签，可直接展示/朗读。
 */
function parseEmotion(raw) {
  let text = String(raw == null ? "" : raw).trim()
  let emotion = ""

  const patterns = [
    /^\[情绪[:：]\s*([^\]\s]{1,6})\s*\]/,
    /^\[([^\]\s]{1,6})\]/,
    /^【情绪[:：]\s*([^】\s]{1,6})\s*】/,
    /^【([^】\s]{1,6})】/
  ]

  for (const re of patterns) {
    const m = text.match(re)
    if (!m) continue
    const candidate = m[1].replace(/[:：]/g, "")
    if (EMOTIONS.includes(candidate)) {
      emotion = candidate
      text = text.slice(m[0].length).trim()
      break
    }
    // 标签位置对了但情绪词不在白名单里：也剥掉，免得念出来
    if (/^(情绪|心情)$/.test(candidate)) {
      text = text.slice(m[0].length).trim()
      break
    }
  }

  return { emotion, text }
}

function expressionFor(emotion) {
  const idx = EMOTION_TO_EXPRESSION[emotion]
  return idx ? `expression${idx}` : ""
}

module.exports = {
  EMOTIONS,
  EMOTION_TO_EXPRESSION,
  buildSystemPrompt,
  parseEmotion,
  expressionFor
}
