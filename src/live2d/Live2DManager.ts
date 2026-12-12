import * as PIXI from "pixi.js"
import { Live2DModel } from "pixi-live2d-display/cubism4"
import type { PixiManager } from "./PixiManager"

export const Param = {
  MouthOpenY: "ParamMouthOpenY",
  MouthForm: "ParamMouthForm",
  EyeBallX: "ParamEyeBallX",
  EyeBallY: "ParamEyeBallY",
  AngleX: "ParamAngleX",
  AngleY: "ParamAngleY",
  AngleZ: "ParamAngleZ",
  BodyAngleX: "ParamBodyAngleX",
} as const

export interface LoadOptions {
  modelFile?: string
  /** 鑷姩缂╂斁鍒扮敾甯冪殑鍊嶆暟锛? = 鍒氬ソ閾烘弧瀹夊叏鍖?*/
  scaleFactor?: number
  /** 鐩稿鐢诲竷涓績鐨勫亸绉伙紙鎸夌敾甯冩瘮渚嬶紝0.5 = 鍗婁釜鐢诲竷锛?*/
  offsetX?: number
  offsetY?: number
}

export class Live2DManager {
  private _pixi: PixiManager
  private _model: Live2DModel | null = null
  private _currentModelName = ""
  private _scale = 0.18
  private _autoScale = 0.18
  private _scaleFactor = 1
  private _offsetX = 0
  private _offsetY = 0
  private _baseX = 0
  private _baseY = 0

  // Smooth eye tracking state
  private _targetAngle = 0    // rad
  private _targetDist = 0     // 0..1
  private _curAngle = 0
  private _curDist = 0
  private _tickerFn: ((dt: number) => void) | null = null

  constructor(pixi: PixiManager) {
    this._pixi = pixi
    Live2DModel.registerTicker(PIXI.Ticker)
  }

  get loaded(): boolean { return this._model !== null }
  get modelName(): string { return this._currentModelName }
  get model(): Live2DModel | null { return this._model }
  get scale(): number { return this._scale }
  get scaleFactor(): number { return this._scaleFactor }
  get canvasRect(): DOMRect | null {
    return this._pixi.canvas.getBoundingClientRect()
  }

  async loadModel(folderName: string, options: LoadOptions = {}): Promise<void> {
    this._scaleFactor = options.scaleFactor ?? 1
    this._offsetX = options.offsetX ?? 0
    this._offsetY = options.offsetY ?? 0

    if (this._model) {
      this._pixi.app.stage.removeChild(this._model)
      this._model.destroy()
      this._model = null
    }

    const base = import.meta.env.BASE_URL || "/"
    const fileName = options.modelFile || `${folderName}.model3.json`
    const url = `${base}live2d/${encodeURIComponent(folderName)}/${encodeURIComponent(fileName)}`

    this._model = await Live2DModel.from(url, {
      autoHitTest: false,
      autoFocus: false,
      autoInteract: false
    })
    this._model.eventMode = "none"
    this._model.interactiveChildren = false
    this._model.anchor.set(0.5, 0.5)

    this._pixi.app.stage.addChild(this._model)
    this._currentModelName = folderName

    this.fitToCanvas()
    this._startTicker()
  }

  /** 鎸夊師濮嬬敾甯冨昂瀵哥瓑姣旂缉鏀撅紝璁╄鑹插垰濂借惤鍦ㄩ€忔槑绐楀彛閲?*/
  fitToCanvas(): void {
    const model = this._model
    if (!model) return

    const im: any = (model as any).internalModel
    const originW = im?.originalWidth || im?.width || 1024
    const originH = im?.originalHeight || im?.height || 2048

    const cw = this._pixi.width
    const ch = this._pixi.height
    const targetW = cw * 0.94
    const targetH = ch * 0.92

    let s = Math.min(targetW / originW, targetH / originH)
    if (!isFinite(s) || s <= 0) s = 0.2
    s = Math.min(s, 2)

    this._autoScale = s
    this._scale = s * this._scaleFactor
    model.scale.set(this._scale)

    this._baseX = cw * 0.5 + cw * this._offsetX
    this._baseY = ch * 0.5 + ch * this._offsetY
    model.x = this._baseX
    model.y = this._baseY
    this.snapToBottom()
  }

  /** 让脚底贴住窗口底部（贴图四周有透明留白，按贴图尺寸居中会把脚切掉） */
  private snapToBottom(): void {
    const model = this._model
    if (!model) return
    const ch = this._pixi.height
    if (!ch) return
    try {
      const b = model.getBounds()
      if (!b || !b.height) return
      const margin = Math.max(2, ch * 0.02)
      let dy = ch - margin - (b.y + b.height)
      if (dy < 0) dy = Math.max(dy, margin - b.y) // 往上收时别把头顶切掉
      if (Math.abs(dy) > 0.5) {
        this._baseY += dy
        model.y = this._baseY
      }
    } catch {
      /* 模型还没加载完，忽略 */
    }
  }

  /** 璋冩暣缂╂斁鍊嶆暟锛堢浉瀵硅嚜閫傚簲澶у皬锛?*/
  setScaleFactor(factor: number): void {
    this._scaleFactor = Math.max(0.4, Math.min(2.2, factor))
    this._scale = this._autoScale * this._scaleFactor
    this._model?.scale.set(this._scale)
    this._baseX = this._pixi.width * 0.5 + this._pixi.width * this._offsetX
    this._baseY = this._pixi.height * 0.5 + this._pixi.height * this._offsetY
    this.center()
    this.snapToBottom()
  }

  // -- Smooth ticker --
  private _startTicker(): void {
    if (this._tickerFn) return
    this._tickerFn = (dt: number) => {
      const f = Math.min(1, dt * 3)
      let da = this._targetAngle - this._curAngle
      while (da > Math.PI) da -= Math.PI * 2
      while (da < -Math.PI) da += Math.PI * 2
      this._curAngle += da * f
      this._curDist += (this._targetDist - this._curDist) * f

      const nx = Math.cos(this._curAngle) * this._curDist
      const ny = Math.sin(this._curAngle) * this._curDist
      this.setParameter(Param.EyeBallX, nx * 1.2)
      this.setParameter(Param.EyeBallY, ny * 1.2)
      this.setParameter(Param.AngleX, nx * 25)
      this.setParameter(Param.AngleY, ny * 20)
      this.setParameter(Param.AngleZ, nx * ny * -15)
      this.setParameter(Param.BodyAngleX, nx * 10)
    }
    this._pixi.app.ticker.add(this._tickerFn)
  }

  private _stopTicker(): void {
    if (this._tickerFn) {
      this._pixi.app.ticker.remove(this._tickerFn)
      this._tickerFn = null
    }
  }

  /**
   * 瑙嗙嚎璺熼殢銆傚弬鏁板繀椤绘槸**瑙嗗彛鍧愭爣**锛坈lientX/clientY锛屽嵆 getBoundingClientRect 鐨勫潗鏍囩郴锛夈€?   * 鏃╂湡鐗堟湰浼犱簡 screenX/screenY锛岃窡 rect.left锛堣鍙ｅ潗鏍囷級鐩稿噺浼氭案杩滃緱鍒颁竴涓法澶х殑鍋忓樊锛?   * 缁撴灉绐楀彛涓€鍔ㄨ剳琚嬪氨鐢╁埌鏋侀檺銆傝繖閲岀粺涓€鎸夎鍙ｅ潗鏍囩畻銆?   */
  lookAt(clientX: number, clientY: number): void {
    const rect = this.canvasRect
    if (!rect || rect.width === 0 || rect.height === 0) return
    const x = clientX - rect.left
    const y = clientY - rect.top
    const cx = rect.width / 2
    const cy = rect.height * 0.3
    const dx = x - cx
    const dy = cy - y
    const maxR = Math.max(rect.width, rect.height) * 1.2
    const r = Math.min(Math.sqrt(dx * dx + dy * dy), maxR)
    this._targetAngle = Math.atan2(dy, dx)
    this._targetDist = r / maxR
  }

  /** 榧犳爣闈犺繎鏃剁殑杞诲井鍓嶅€撅紙涓嶇湅灞忓箷鏃剁敤杩欎釜鎱㈡參鍥炴锛?*/
  resetGaze(): void {
    this._targetAngle = 0
    this._targetDist = 0.12
  }

  // -- Parameters --
  private getCore(): any {
    return (this._model?.internalModel as any)?.coreModel ?? null
  }

  setParameter(id: string, value: number): void {
    const core = this.getCore()
    if (core && typeof core.setParameterValueById === "function") {
      core.setParameterValueById(id, value)
    }
  }

  /** 鍙ｅ瀷锛?~1 */
  setMouthOpen(open: number): void {
    const v = Math.max(0, Math.min(1, open))
    this.setParameter(Param.MouthOpenY, v)
    // 璇磋瘽鏃跺槾瑙掔◢寰笂鎵竴鐐圭偣
    this.setParameter(Param.MouthForm, v > 0.05 ? 0.35 : 0.1)
  }

  // -- Motions / Expressions --
  motionGroups(): string[] {
    const mm: any = (this._model?.internalModel as any)?.motionManager
    const defs = mm?.definitions
    return defs && typeof defs === "object" ? Object.keys(defs) : []
  }

  expressionNames(): string[] {
    const mm: any = (this._model?.internalModel as any)?.motionManager
    const list = mm?.expressionManager?.definitions
    if (!Array.isArray(list)) return []
    return list.map((d: any) => d?.Name).filter(Boolean)
  }

  playMotion(group: string, index = 0): void {
    const groups = this.motionGroups()
    if (!groups.length || !groups.includes(group)) return
    try {
      this._model?.motion(group, index)
    } catch {}
  }

  /** 闅忔満鎾竴涓瓨鍦ㄧ殑鍔ㄤ綔缁勶紝娌℃湁鍔ㄤ綔灏变粈涔堥兘涓嶅仛 */
  randomMotion(): void {
    const groups = this.motionGroups()
    if (!groups.length) return
    const preferred = ["Tap", "Idle", "TapBody", "Tap@Body"].filter((g) => groups.includes(g))
    const group = preferred.length
      ? preferred[Math.floor(Math.random() * preferred.length)]
      : groups[0]
    const count = (this._model?.internalModel as any)?.motionManager?.definitions?.[group]?.length || 1
    this.playMotion(group, Math.floor(Math.random() * Math.max(1, count)))
  }

  setExpression(name: string): void {
    if (!name) return
    try {
      this._model?.expression(name)
    } catch {}
  }

  clearExpression(): void {
    const em: any = (this._model?.internalModel as any)?.motionManager?.expressionManager
    try {
      if (em?.resetExpression) em.resetExpression()
      else if (em?.expressions) em.expressions = []
    } catch {}
  }

  setPosition(x: number, y: number): void {
    if (this._model) {
      this._model.x = x
      this._model.y = y
    }
  }

  center(): void {
    if (this._model) {
      this._model.x = this._baseX
      this._model.y = this._baseY
    }
  }

  /** 灞忓箷鍧愭爣鏄惁钀藉湪瑙掕壊韬笂锛堢敤鏉ュ垽鏂?鎴冲ス"杩樻槸"鎷栫獥鍙?锛?*/
  containsPoint(clientX: number, clientY: number): boolean {
    const model = this._model
    const rect = this.canvasRect
    if (!model || !rect || !rect.width) return false
    const x = clientX - rect.left
    const y = clientY - rect.top
    try {
      const b = model.getBounds()
      return x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height
    } catch {
      return false
    }
  }

  /** 角色在窗口内的矩形（client 坐标），用来把工具条贴在她脚边 */
  modelRect(): { left: number; top: number; width: number; height: number } | null {
    const model = this._model
    const rect = this.canvasRect
    if (!model || !rect || !rect.width) return null
    try {
      const b = model.getBounds()
      if (!b || !Number.isFinite(b.width) || b.width <= 0) return null
      return { left: rect.left + b.x, top: rect.top + b.y, width: b.width, height: b.height }
    } catch {
      return null
    }
  }

  hitTest(x: number, y: number): string[] {
    return this._model?.hitTest(x, y) ?? []
  }

  destroy(): void {
    this._stopTicker()
    if (this._model) {
      this._pixi.app.stage.removeChild(this._model)
      this._model.destroy()
      this._model = null
    }
  }
}
