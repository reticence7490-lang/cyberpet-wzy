import { reactive, computed } from "vue"
import { stripEmotionTag } from "./lib/text"

const electron =
  (window as any).electron || ((window as any).require ? (window as any).require("electron") : {})

const rawIpc: any = electron && electron.ipcRenderer

export const hasIPC = !!rawIpc

// 浏览器里（没有 Electron）给一份空实现，免得任何一次 ipc 调用把页面炸掉
export const ipc: any =
  rawIpc ||
  {
    invoke: async () => null,
    send: () => {},
    sendSync: () => null,
    on: () => () => {},
    removeAllListeners: () => {}
  }
export const isSettings = window.location.hash === "#settings"

export interface ConversationItem {
  role: "user" | "assistant"
  content: string
  emotion?: string
}

export interface ConfirmRequest {
  id: string
  title: string
  detail: string
  risk?: string
}

export interface ToolLogEntry {
  kind?: string
  name: string
  status: "running" | "ok" | "fail"
  message?: string
  args?: any
  time?: number
}

export const state = reactive({
  initialized: false,
  cfg: null as any,
  conversation: [] as ConversationItem[],
  streamText: "",
  busy: false,
  confirm: null as ConfirmRequest | null,
  logs: [] as ToolLogEntry[],
  lastError: "",
  toast: "",
  listening: false,
  toggleRecordingHandler: null as null | (() => void),
  speakHandler: null as null | ((text: string, emotion: string) => void),
  deltaHandler: null as null | ((text: string) => void)
})

let toastTimer: number | null = null

export function toast(message: string, ms = 2600): void {
  state.toast = message
  if (toastTimer) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    state.toast = ""
  }, ms)
}

export const displayConversation = computed(() =>
  state.conversation.map((m) => ({
    role: m.role,
    text: m.role === "user" ? m.content : stripEmotionTag(m.content),
    emotion: m.emotion || ""
  }))
)

export async function initStore(): Promise<void> {
  if (!hasIPC) {
    toast("请在 Electron 里运行（npm run dev:electron）")
    return
  }
  if (state.initialized) return
  state.initialized = true

  state.cfg = await ipc.invoke("cfg:get")
  state.conversation = ipc.sendSync("conv:get") || []
  state.logs = (await ipc.invoke("conv:logs")) || []

  ipc.on("conv:update", (_e: any, msgs: ConversationItem[]) => {
    state.conversation = msgs || []
  })

  ipc.on("cfg:update", (_e: any, cfg: any) => {
    state.cfg = cfg
  })

  ipc.on("chat:delta", (_e: any, payload: { text: string }) => {
    state.streamText = payload?.text || ""
    if (state.deltaHandler) state.deltaHandler(state.streamText)
  })

  ipc.on("chat:tool", (_e: any, payload: any) => {
    if (payload?.phase === "start") {
      state.streamText = ""
      state.busy = true
    }
  })

  ipc.on("chat:done", (_e: any, payload: any) => {
    state.streamText = ""
    state.busy = false
    if (state.speakHandler) state.speakHandler(payload.text, payload.emotion || "")
  })

  ipc.on("chat:error", (_e: any, payload: { message: string }) => {
    state.streamText = ""
    state.busy = false
    state.lastError = payload?.message || "出错了"
    toast(`出错了：${state.lastError.slice(0, 60)}`, 5000)
  })

  ipc.on("tool:log", (_e: any, logs: ToolLogEntry[]) => {
    state.logs = logs || []
  })

  ipc.on("tool:confirm", (_e: any, payload: ConfirmRequest) => {
    state.confirm = payload
  })

  ipc.on("toggle-recording", () => {
    if (state.toggleRecordingHandler) state.toggleRecordingHandler()
  })
}

export async function sendMessage(text: string): Promise<void> {
  const input = String(text || "").trim()
  if (!input || state.busy) return
  state.busy = true
  state.lastError = ""
  state.streamText = ""

  try {
    const res = await ipc.invoke("chat:send", { text: input })
    if (!res?.ok && !res?.aborted) {
      state.lastError = res?.error || "发送失败"
      toast(state.lastError.slice(0, 80), 5000)
    }
  } catch (e: any) {
    state.lastError = e?.message || String(e)
    toast(state.lastError.slice(0, 80), 5000)
  } finally {
    state.busy = false
  }
}

export function abortMessage(): void {
  ipc?.send?.("chat:abort")
  state.busy = false
}

export async function clearConversation(): Promise<void> {
  await ipc.invoke("conv:clear")
  toast("聊天记录已清空")
}

export function replyConfirm(approved: boolean): void {
  const req = state.confirm
  state.confirm = null
  if (req) ipc.send("tool:reply", { id: req.id, approved })
}

export async function saveCfg(patch: any): Promise<void> {
  const res = await ipc.invoke("cfg:update", patch)
  if (res?.cfg) state.cfg = res.cfg
}

export async function saveApiKey(key: string): Promise<void> {
  const res = await ipc.invoke("cfg:set-api-key", key)
  if (res?.cfg) state.cfg = res.cfg
  toast(key.trim() ? "API Key 已保存" : "API Key 已清空")
}

export async function testConnection(): Promise<{ ok: boolean; message: string }> {
  return await ipc.invoke("cfg:test")
}

export async function listVoices(): Promise<string[]> {
  return await ipc.invoke("cfg:voices")
}

export async function speakText(text: string): Promise<any> {
  return await ipc.invoke("tts:speak", { text })
}

export async function recognizeWav(wav: ArrayBuffer): Promise<any> {
  return await ipc.invoke("asr:recognize", wav)
}

export function openSettings(): void {
  ipc?.send?.("open-settings")
}

export function closeWindow(): void {
  ipc?.send?.("close-window")
}

export function quitApp(): void {
  ipc?.send?.("close-window")
}

export async function openRootFolder(): Promise<void> {
  const res = await ipc.invoke("files:open-root")
  if (!res?.ok) toast(res?.error || "打不开文件夹")
}
