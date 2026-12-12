export interface ModelPreset {
  /** 与 cfg.pet.model 对应 */
  name: string
  /** public/live2d/<dir>/ 下的 model3.json 文件名 */
  file: string
  label: string
  note: string
  /** 是否自带 LipSync 参数组（可以直接驱动口型） */
  hasLipSync: boolean
  /** 自带表情数量（expression1..N） */
  expressionCount: number
  /** 自带动作数量 */
  motionCount: number
}

export const MODEL_PRESETS: ModelPreset[] = [
  {
    name: "MousseJiu1.0",
    file: "moussejiu1.model3.json",
    label: "慕斯酒（推荐）",
    note: "自带红脸/黑脸/星星眼等 8 个表情，口型参数齐全，没有动作，靠待机呼吸+口型活着",
    hasLipSync: true,
    expressionCount: 8,
    motionCount: 0
  },
  {
    name: "纳西妲l2d",
    file: "草神.model3.json",
    label: "纳西妲",
    note: "有 Idle 动作和点击互动（戳花/戳头），口型需要手动推参数",
    hasLipSync: false,
    expressionCount: 0,
    motionCount: 1
  },
  {
    name: "LSS",
    file: "LSS.model3.json",
    label: "LSS",
    note: "最朴素的模型，没有动作也没有表情，只有基础待机",
    hasLipSync: false,
    expressionCount: 0,
    motionCount: 0
  }
]

export const DEFAULT_MODEL = "MousseJiu1.0"

export function resolveModel(name?: string): ModelPreset {
  const hit = MODEL_PRESETS.find((m) => m.name === name)
  return hit || MODEL_PRESETS[0]
}

/** 生成模型 json 的完整路径 */
export function modelUrl(preset: ModelPreset): string {
  const base = (import.meta.env.BASE_URL || "/").replace(/\/$/, "")
  return `${base}/live2d/${encodeURIComponent(preset.name)}/${encodeURIComponent(preset.file)}`
}

/** 模型加载失败时的兜底配置（和旧 demo 的 LSS 配置一致） */
export const fallbackModelConfig = {
  url: modelUrl(MODEL_PRESETS[0]),
  autoInteract: false,
  scale: 0,
  layout: { centerX: 0.5, centerY: 0.42, width: 0.9 }
}
