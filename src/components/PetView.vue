<template>
  <div
    class="pet-root"
    :class="{ 'is-listening': state.listening, 'is-busy': state.busy }"
    @contextmenu.prevent="openMenu"
    @pointerdown="onPointerDown"
    @pointermove="onHoverMove"
    @dblclick="openChat"
  >
    <!-- 对话气泡 -->
    <div v-if="bubble" class="bubble" :class="{ small: bubbleIsHint }">
      <div class="bubble-text">{{ bubble }}</div>
      <div v-if="state.busy" class="dots"><i></i><i></i><i></i></div>
    </div>

    <!-- 角色 -->
    <Live2DCanvas
      ref="canvasRef"
      class="stage"
      :width="W"
      :height="STAGE_H"
      :model-name="modelName"
      :model-file="modelFile"
      :scale-factor="scaleFactor"
      :offset-y="0.06"
      @loaded="onLoaded"
      @error="onModelError"
    />

    <!-- 底部工具条：常驻显示，坐在角色脚下方那一绺空白里，不会挡住她 -->
    <div v-if="!state.confirm && !showInput" class="dockbar">
      <div class="dock">
        <button class="dock-btn" title="说句话" @pointerdown.stop @click.stop="openChat">💬</button>
        <button class="dock-btn" :class="{ active: state.listening }" title="按一下说话" @pointerdown.stop @click.stop="toggleMic">
          {{ state.listening ? '⏹' : '🎤' }}
        </button>
        <button class="dock-btn" title="设置" @pointerdown.stop @click.stop="openSettings">⚙️</button>
      </div>
    </div>

    <!-- 快捷输入 -->
    <transition name="pop">
      <div v-if="showInput" class="quick" @pointerdown.stop>
        <input
          ref="inputRef"
          v-model="draft"
          class="quick-input"
          type="text"
          :placeholder="state.listening ? '正在听你说…' : '跟我说点什么…'"
          @keydown.enter="submit"
          @keydown.esc="closeChat"
        />
        <button class="quick-send" :disabled="!draft.trim() || state.busy" @click="submit">说</button>
      </div>
    </transition>

    <!-- 工具确认 -->
    <div v-if="state.confirm" class="confirm" @pointerdown.stop>
      <div class="confirm-title">{{ state.confirm.title }}</div>
      <pre class="confirm-detail">{{ state.confirm.detail }}</pre>
      <div class="confirm-actions">
        <button class="btn ghost" @click="replyConfirm(false)">不要</button>
        <button class="btn primary" @click="replyConfirm(true)">可以</button>
      </div>
    </div>

    <!-- 右键菜单 -->
    <div v-if="menu" class="menu" :style="{ left: menu.x + 'px', top: menu.y + 'px' }" @pointerdown.stop>
      <div class="menu-item" @click="openSettings(); menu = null">设置</div>
      <div class="menu-item" @click="doSpeakTest(); menu = null">让她说句话</div>
      <div class="menu-item" @click="changeModel(); menu = null">换身衣服</div>
      <div class="menu-item" @click="clearConversation(); menu = null">清空聊天</div>
      <div class="menu-sep"></div>
      <div class="menu-item danger" @click="quit">退出桌宠</div>
    </div>

    <div v-if="state.toast" class="toast">{{ state.toast }}</div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onBeforeUnmount } from "vue"
import Live2DCanvas from "./Live2DCanvas.vue"
import {
  state,
  ipc,
  initStore,
  toast,
  sendMessage,
  replyConfirm,
  openSettings,
  quitApp,
  clearConversation,
  speakText,
  recognizeWav
} from "../store"
import { VoicePlayer, MicRecorder } from "../lib/voice"
import { splitForSpeech, stripEmotionTag } from "../lib/text"
import { expressionFor } from "../lib/emotion"
import { MODEL_PRESETS, resolveModel } from "../config"

const W = 360
// 窗口 520 高，其中底部 46px 留给常驻工具条，角色只占上面 474
const STAGE_H = 474
const H = 520

const canvasRef = ref<any>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const player = new VoicePlayer()
const mic = new MicRecorder()

const bubble = ref("")
const bubbleIsHint = ref(false)
const draft = ref("")
const showInput = ref(false)
const hovering = ref(false)
const menu = ref<null | { x: number; y: number }>(null)

let bubbleTimer: number | null = null
let exprTimer: number | null = null
let mouthRaf = 0
let idleTimer: number | null = null
let micTimer: number | null = null
let speakSeq = 0
let ignoreMouse = true
let lastLook = 0
let offCursor: (() => void) | null = null

const modelPreset = computed(() => resolveModel(state.cfg?.pet?.model))
const modelName = computed(() => modelPreset.value.name)
const modelFile = computed(() => state.cfg?.pet?.modelFile || modelPreset.value.file)
const scaleFactor = computed(() => {
  const s = Number(state.cfg?.pet?.scale || 0)
  return s > 0 ? s : 1
})

/* ---------- 气泡 ---------- */
function showBubble(text: string, ms = 5200, hint = false): void {
  bubble.value = text
  bubbleIsHint.value = hint
  if (bubbleTimer) window.clearTimeout(bubbleTimer)
  bubbleTimer = null
  if (ms > 0) {
    bubbleTimer = window.setTimeout(() => {
      bubble.value = ""
      bubbleTimer = null
    }, ms)
  }
}

const POKE_LINES = [
  "诶…别戳啦，痒",
  "我在呢，你说",
  "再戳我就要生气咯",
  "唔…今天也要一起玩",
  "主人是不是没事干呀",
  "抱抱～",
  "刚才想到一个好玩的事",
  "你手好凉哦"
]

/* ---------- 表情 / 动作 ---------- */
function applyEmotion(emotion: string): void {
  const lm = canvasRef.value?.live2d
  if (!lm) return
  const name = expressionFor(emotion)
  if (name && lm.expressionNames().includes(name)) lm.setExpression(name)
  lm.randomMotion()
  if (exprTimer) window.clearTimeout(exprTimer)
  exprTimer = window.setTimeout(() => {
    canvasRef.value?.clearExpression()
    exprTimer = null
  }, 6500)
}

/* ---------- 说话 ---------- */
async function speakTextOut(text: string, emotion = ""): Promise<void> {
  const clean = stripEmotionTag(String(text || "")).trim()
  if (!clean) return
  applyEmotion(emotion)
  const sentences = splitForSpeech(clean)
  if (!sentences.length) return

  const seq = ++speakSeq
  player.stop()

  let next: Promise<any> | null = null
  for (let i = 0; i < sentences.length; i++) {
    if (seq !== speakSeq) return
    const req = next || speakText(sentences[i])
    next = i + 1 < sentences.length ? speakText(sentences[i + 1]) : null

    let res: any = null
    try {
      res = await req
    } catch (e: any) {
      res = { ok: false, error: e?.message || String(e) }
    }
    if (seq !== speakSeq) return
    if (!res?.ok) {
      if (i === 0) toast(`语音合成失败：${res?.error || "未知错误"}`, 5000)
      return
    }
    showBubble(sentences[i], 0)
    const p = player.playBase64(res.base64, res.mime)
    await p
    if (seq !== speakSeq) return
  }
}

state.speakHandler = (text: string, emotion: string) => {
  showBubble(stripEmotionTag(text), 7000)
  void speakTextOut(text, emotion)
}

state.deltaHandler = (text: string) => {
  if (text) showBubble(stripEmotionTag(text).slice(-140), 0, true)
}

/* ---------- 口型循环 ---------- */
function startMouthLoop(): void {
  let tickCount = 0
  const tick = () => {
    const lm = canvasRef.value?.live2d
    if (lm) {
      const t = performance.now() / 1000
      const speaking = player.playing
      const env = speaking
        ? player.level * (0.7 + 0.3 * Math.sin(t * 17))
        : 0
      lm.setMouthOpen(Math.max(0, Math.min(1, env * 1.25)))
      if (!speaking && state.listening) {
        lm.setMouthOpen(0.12)
      }
      tickCount++
    }
    mouthRaf = requestAnimationFrame(tick)
  }
  mouthRaf = requestAnimationFrame(tick)
}

/* ---------- 指针：拖动 vs 戳 ---------- */
// 拖动用「绝对锚点」：只报按下时的屏幕坐标和当前屏幕坐标，窗口位置由主进程按锚点算。
// 不再逐帧累加增量 —— 累加版本一旦丢一帧事件就会越拖越偏，表现为「窗口跑了、按钮还在原地」。
let drag: null | { sx: number; sy: number; moved: boolean } = null

function onPointerDown(e: PointerEvent): void {
  if (e.button !== 0) return
  if (menu.value) {
    menu.value = null
    return
  }
  drag = { sx: e.clientX, sy: e.clientY, moved: false }
  setIgnoreMouse(false)
  window.addEventListener("pointermove", onDragMove)
  window.addEventListener("pointerup", onDragUp)
  window.addEventListener("pointercancel", onDragUp)
}

function onDragMove(e: PointerEvent): void {
  if (!drag) return
  // 兜底：鼠标在窗口外松开时 pointerup 会丢，按钮状态变成 0，这里补收尾
  if (e.buttons === 0) {
    onDragUp(e)
    return
  }
  const dist = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy)
  if (!drag.moved) {
    if (dist <= 4) return
    drag.moved = true
    // 越过阈值才开始拖：把「抓取点」（窗口内坐标）交给主进程，
    // 之后由主进程按系统光标位置贴住这个点，渲染层不再参与计算。
    ipc.send("pet:drag", { phase: "start", clientX: drag.sx, clientY: drag.sy })
  }
}

function onDragUp(e: PointerEvent): void {
  window.removeEventListener("pointermove", onDragMove)
  window.removeEventListener("pointerup", onDragUp)
  window.removeEventListener("pointercancel", onDragUp)
  const wasDrag = drag?.moved
  if (wasDrag) ipc.send("pet:drag", { phase: "end" })
  drag = null
  if (!wasDrag) poke(e.clientX, e.clientY)
}

function poke(clientX: number, clientY: number): void {
  if (!inModel(clientX, clientY)) return
  const line = POKE_LINES[Math.floor(Math.random() * POKE_LINES.length)]
  showBubble(line, 4200)
  applyEmotion(Math.random() > 0.5 ? "害羞" : "好奇")
  void speakTextOut(line, "")
  const root = document.querySelector(".pet-root") as HTMLElement | null
  if (root) {
    root.classList.remove("bounce")
    void root.offsetWidth
    root.classList.add("bounce")
  }
}

function onHoverMove(e: PointerEvent): void {
  hovering.value = true
  const over = isOverPet(e.clientX, e.clientY)

  // 拖拽过程中绝不切换 click-through：Windows 上切一次就会丢鼠标捕获，pointerup 收不到
  if (!drag) setIgnoreMouse(!over)

  const now = performance.now()
  if (now - lastLook > 40) {
    lastLook = now
    canvasRef.value?.lookAt(e.clientX, e.clientY)
  }
}

// 命中判定：直接用角色包围盒（比 pixi 的网格 hit-test 稳，后者没有 HitAreas 时会飘）
function inModel(clientX: number, clientY: number): boolean {
  const r = canvasRef.value?.getModelRect?.()
  if (!r) return clientY <= STAGE_H
  const pad = 10
  return (
    clientX >= r.left - pad &&
    clientX <= r.left + r.width + pad &&
    clientY >= r.top - pad &&
    clientY <= r.top + r.height + pad
  )
}

/** 这个点该不该让宠物窗口接收鼠标（角色本体 / 工具条 / 弹出的面板） */
function isOverPet(clientX: number, clientY: number): boolean {
  return (
    inModel(clientX, clientY) ||
    showInput.value ||
    !!state.confirm ||
    !!menu.value ||
    overDock(clientX, clientY)
  )
}

function onHostCursor(payload: any): void {
  if (!payload) return
  const { inside, clientX, clientY } = payload
  if (!inside) {
    if (drag) return
    hovering.value = false
    menu.value = null
    setIgnoreMouse(true)
    return
  }
  hovering.value = true
  if (!drag) setIgnoreMouse(!isOverPet(clientX, clientY))

  const now = performance.now()
  if (now - lastLook > 40) {
    lastLook = now
    canvasRef.value?.lookAt(clientX, clientY)
  }
}

function overDock(clientX: number, clientY: number): boolean {
  const dock = document.querySelector(".dock") as HTMLElement | null
  if (!dock) return false
  const r = dock.getBoundingClientRect()
  if (!r.width) return false
  return clientX >= r.left - 6 && clientX <= r.right + 6 && clientY >= r.top - 6 && clientY <= r.bottom + 6
}

/* ---------- 工具条 ---------- */
// 常驻显示，坐在窗口最底部那条 46px 空白里（角色只占上面 474px），
// 所以无论怎么拖、怎么缩放，它都不会压在角色身上。

function setIgnoreMouse(ignore: boolean): void {
  if (ignoreMouse === ignore) return
  ignoreMouse = ignore
  ipc.send("pet:ignore-mouse", ignore)
}

/* ---------- 右键菜单 ---------- */
function openMenu(e: MouseEvent): void {
  const x = Math.min(e.clientX, W - 130)
  const y = Math.min(e.clientY, H - 190)
  menu.value = { x, y }
  setIgnoreMouse(false)
}

function changeModel(): void {
  const list = MODEL_PRESETS
  const idx = list.findIndex((m) => m.name === modelName.value)
  const next = list[(idx + 1) % list.length]
  state.cfg.pet = { ...(state.cfg.pet || {}), model: next.name, modelFile: next.file, scale: 0 }
  ipc.invoke("cfg:update", { pet: state.cfg.pet })
  showBubble(`换好了：${next.label}`, 3200)
}

function doSpeakTest(): void {
  const t = state.cfg?.pet?.name ? `我是${state.cfg.pet.name}，听得到吗` : "听得到吗"
  showBubble(t, 4200)
  void speakTextOut(t, "开心")
}

function quit(): void {
  player.dispose()
  quitApp()
}

/* ---------- 快捷输入 ---------- */
function openChat(): void {
  showInput.value = true
  setIgnoreMouse(false)
  ipc.send("pet:focus")
  window.setTimeout(() => inputRef.value?.focus(), 60)
}

function closeChat(): void {
  showInput.value = false
  draft.value = ""
}

async function submit(): Promise<void> {
  const text = draft.value.trim()
  if (!text) return
  draft.value = ""
  showBubble(text, 4000)
  await sendMessage(text)
}

/* ---------- 麦克风 ---------- */
async function toggleMic(): Promise<void> {
  if (state.listening) {
    await finishMic()
    return
  }
  try {
    await mic.start()
    state.listening = true
    showBubble("听着呢，说完再点一下…", 0, true)
    if (micTimer) window.clearTimeout(micTimer)
    micTimer = window.setTimeout(() => void finishMic(), 15000)
  } catch (e: any) {
    toast(`麦克风打不开：${e?.message || e}`, 5000)
  }
}

async function finishMic(): Promise<void> {
  if (micTimer) {
    window.clearTimeout(micTimer)
    micTimer = null
  }
  state.listening = false
  const out = await mic.stop()
  if (!out) {
    showBubble("没听到声音呀", 3000)
    return
  }
  showBubble("让我想想…", 0, true)
  const res = await recognizeWav(out.wav)
  if (!res?.ok) {
    showBubble(`没听清：${String(res?.error || "").slice(0, 40)}`, 5000, true)
    return
  }
  const text = String(res.text || "").trim()
  if (!text) {
    showBubble("没听清，再试一次？", 3500)
    return
  }
  showBubble(text, 4000)
  await sendMessage(text)
}

/* ---------- 生命周期 ---------- */
function onLoaded(): void {
  canvasRef.value?.resetGaze()
  showBubble("醒啦～", 2500)
}

function onModelError(msg: string): void {
  showBubble(`模型没加载出来：${msg.slice(0, 40)}`, 6000, true)
}

function startIdle(): void {
  const loop = () => {
    idleTimer = window.setTimeout(() => {
      if (!state.busy && !player.playing && !state.confirm && !showInput.value) {
        const lm = canvasRef.value?.live2d
        if (lm) {
          const r = Math.random()
          if (r < 0.45) {
            lm.randomMotion()
          } else if (r < 0.7) {
            lm.setExpression(expressionFor("好奇"))
            window.setTimeout(() => canvasRef.value?.clearExpression(), 3000)
          }
        }
      }
      loop()
    }, 10000 + Math.random() * 15000)
  }
  loop()
}

onMounted(async () => {
  ipc.send("resize-pet-window", W, H)
  await initStore()
  startMouthLoop()
  startIdle()

  // 主进程轮询光标（不依赖系统的鼠标消息转发）
  offCursor = ipc.on("pet:cursor", (_e: unknown, payload: any) => onHostCursor(payload))

  const name = state.cfg?.pet?.name || "小九"
  if (!state.conversation.length) {
    const greet = `主人～我是${name}，按 ${state.cfg?.shortcut || "Ctrl+Alt+L"} 或者戳我一下就能说话`
    showBubble(greet, 6000)
    applyEmotion("开心")
  } else {
    const last = state.conversation[state.conversation.length - 1]
    if (last?.role === "assistant") showBubble(stripEmotionTag(last.content), 5000)
  }

  state.toggleRecordingHandler = () => void toggleMic()
  window.addEventListener("keydown", onKey)
})

function onKey(e: KeyboardEvent): void {
  if (e.key === "Escape") {
    showInput.value = false
    menu.value = null
  }
}

onBeforeUnmount(() => {
  state.speakHandler = null
  state.deltaHandler = null
  state.toggleRecordingHandler = null
  player.dispose()
  mic.cancel()
  if (bubbleTimer) window.clearTimeout(bubbleTimer)
  if (exprTimer) window.clearTimeout(exprTimer)
  if (idleTimer) window.clearTimeout(idleTimer)
  if (micTimer) window.clearTimeout(micTimer)
  if (mouthRaf) cancelAnimationFrame(mouthRaf)
  if (offCursor) offCursor()
  offCursor = null
  window.removeEventListener("pointermove", onDragMove)
  window.removeEventListener("pointerup", onDragUp)
  window.removeEventListener("keydown", onKey)
})
</script>

<style scoped>
.pet-root {
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
  cursor: grab;
}
.pet-root:active { cursor: grabbing; }

.pet-root.bounce .stage {
  animation: poke 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
}
@keyframes poke {
  0% { transform: scale(1, 1); }
  35% { transform: scale(1.04, 0.95) translateY(4px); }
  70% { transform: scale(0.985, 1.02) translateY(-2px); }
  100% { transform: scale(1, 1); }
}

.stage {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 474px;
}

.dockbar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 46px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-right: 6px;
  z-index: 25;
}

.bubble {
  position: absolute;
  top: 6px;
  left: 50%;
  transform: translateX(-50%);
  max-width: 300px;
  min-width: 60px;
  padding: 9px 13px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.95);
  box-shadow: 0 6px 20px rgba(40, 40, 70, 0.18);
  font-size: 13.5px;
  line-height: 1.5;
  color: #2b2b3c;
  z-index: 20;
  pointer-events: none;
  animation: bubbleIn 0.22s ease-out;
  word-break: break-word;
}
.bubble.small { font-size: 12.5px; opacity: 0.92; max-width: 320px; }
@keyframes bubbleIn {
  from { opacity: 0; transform: translateX(-50%) translateY(-6px) scale(0.96); }
  to { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
}
.bubble-text { white-space: pre-wrap; }
.dots { display: flex; gap: 3px; margin-top: 4px; }
.dots i {
  width: 4px; height: 4px; border-radius: 50%;
  background: #8a8aa3; animation: blink 1.1s infinite;
}
.dots i:nth-child(2) { animation-delay: 0.18s; }
.dots i:nth-child(3) { animation-delay: 0.36s; }
@keyframes blink { 0%, 100% { opacity: 0.25; } 50% { opacity: 1; } }

.dock {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.9);
  box-shadow: 0 4px 14px rgba(40, 40, 70, 0.16);
  pointer-events: auto;
}
.dock-btn {
  width: 30px; height: 30px;
  border: none; border-radius: 9px;
  background: transparent;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  transition: background 0.15s, transform 0.15s;
}
.dock-btn:hover { background: rgba(110, 120, 255, 0.14); transform: translateY(-1px); }
.dock-btn.active { background: rgba(255, 90, 120, 0.18); }

.quick {
  position: absolute;
  left: 12px; right: 12px; bottom: 12px;
  display: flex;
  gap: 6px;
  padding: 6px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.94);
  box-shadow: 0 8px 22px rgba(40, 40, 70, 0.2);
  z-index: 30;
}
.quick-input {
  flex: 1;
  min-width: 0;
  border: none; outline: none;
  background: transparent;
  font-size: 13px;
  color: #2b2b3c;
  padding: 4px 6px;
}
.quick-send {
  border: none;
  border-radius: 10px;
  padding: 0 12px;
  background: #6d7bff;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}
.quick-send:disabled { opacity: 0.45; cursor: default; }

.confirm {
  position: absolute;
  left: 10px; right: 10px; top: 50%;
  transform: translateY(-50%);
  padding: 12px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.97);
  box-shadow: 0 12px 30px rgba(30, 30, 60, 0.25);
  z-index: 40;
}
.confirm-title { font-size: 13px; font-weight: 600; color: #2b2b3c; }
.confirm-detail {
  margin: 6px 0 10px;
  max-height: 110px;
  overflow: auto;
  font-size: 11.5px;
  line-height: 1.45;
  color: #5a5a72;
  white-space: pre-wrap;
  word-break: break-all;
  font-family: Consolas, monospace;
}
.confirm-actions { display: flex; gap: 8px; justify-content: flex-end; }
.btn {
  border: none; border-radius: 9px;
  padding: 6px 14px;
  font-size: 12.5px;
  cursor: pointer;
}
.btn.ghost { background: rgba(120, 120, 150, 0.14); color: #4a4a60; }
.btn.primary { background: #6d7bff; color: #fff; }

.menu {
  position: absolute;
  min-width: 118px;
  padding: 5px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.97);
  box-shadow: 0 10px 26px rgba(30, 30, 60, 0.24);
  z-index: 50;
}
.menu-item {
  padding: 7px 10px;
  border-radius: 7px;
  font-size: 12.5px;
  color: #33334a;
  cursor: pointer;
}
.menu-item:hover { background: rgba(110, 120, 255, 0.12); }
.menu-item.danger { color: #d8445f; }
.menu-sep { height: 1px; margin: 4px 6px; background: rgba(0, 0, 0, 0.08); }

.toast {
  position: absolute;
  left: 50%; bottom: 56px;
  transform: translateX(-50%);
  max-width: 300px;
  padding: 7px 12px;
  border-radius: 10px;
  background: rgba(35, 35, 55, 0.9);
  color: #fff;
  font-size: 12px;
  line-height: 1.4;
  z-index: 60;
  pointer-events: none;
}

.is-listening .dock-btn.active { animation: pulse 1.1s infinite; }
@keyframes pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(255, 90, 120, 0.4); }
  50% { box-shadow: 0 0 0 6px rgba(255, 90, 120, 0); }
}

.pop-enter-active, .pop-leave-active { transition: opacity 0.18s, transform 0.18s; }
.pop-enter-from, .pop-leave-to { opacity: 0; transform: translateY(8px); }
.fade-enter-active, .fade-leave-active { transition: opacity 0.18s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
