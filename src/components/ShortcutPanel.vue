<template>
  <div class="shortcut-panel">
    <div class="card">
      <div class="card-title"><span>全局按键</span></div>
      <div class="field">
        <div class="label"><span>按一下就说话</span><span class="pill">{{ saved || "未设置" }}</span></div>
        <div class="recorder" :class="{ recording }" tabindex="0" @click="focusBox" @keydown="onKeyDown">
          {{ recording ? (pending || "请按下组合键…") : saved || "点这里，然后按组合键" }}
        </div>
        <div class="row" style="margin-top: 8px">
          <button class="btn2 primary" :disabled="!pending" @click="apply">保存按键</button>
          <button class="btn2 ghost" @click="reset">恢复 Ctrl+Alt+L</button>
        </div>
        <div class="hint">
          需要至少带一个 Ctrl / Alt / Shift / Win。在桌面任何位置按下去，宠物就会开始录音，再按一次结束。
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>关于</span></div>
      <div class="info-row"><span>版本</span><span class="pill">{{ info.version || "-" }}</span></div>
      <div class="info-row"><span>配置</span><span class="path">{{ info.configPath || "-" }}</span></div>
      <div class="info-row"><span>聊天记录</span><span class="path">{{ info.convPath || "-" }}</span></div>
      <div class="row" style="margin-top: 10px">
        <button class="btn2 ghost" @click="clearConversation">清空聊天记录</button>
        <button class="btn2 ghost" @click="openSettings">打开设置窗口</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>说明</span></div>
      <div class="hint">
        关掉设置窗口不会退出桌宠，她会回到桌面待着；要从托盘右键菜单或这里退出。<br />
        左键拖动可以把她搬到屏幕任何地方，左键点一下是"戳她一下"，双击打开聊天框。
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue"
import { state, ipc, toast, clearConversation, openSettings } from "../store"

const saved = ref(state.cfg?.shortcut || "Ctrl+Alt+L")
const pending = ref("")
const recording = ref(false)
const info = ref<any>({})

function focusBox(e: MouseEvent): void {
  ;(e.currentTarget as HTMLElement).focus()
  recording.value = true
}

const MODIFIER_KEYS = ["Control", "Alt", "Shift", "Meta", "CapsLock", "Tab", "Escape"]

function onKeyDown(e: KeyboardEvent): void {
  e.preventDefault()
  if (e.key === "Escape") {
    recording.value = false
    pending.value = ""
    return
  }
  if (MODIFIER_KEYS.includes(e.key)) {
    recording.value = true
    pending.value = ""
    return
  }

  const parts: string[] = []
  if (e.ctrlKey) parts.push("Ctrl")
  if (e.altKey) parts.push("Alt")
  if (e.shiftKey) parts.push("Shift")
  if (e.metaKey) parts.push("Super")
  parts.push(keyName(e))
  pending.value = parts.join("+")
}

function keyName(e: KeyboardEvent): string {
  const k = e.key
  if (k === " ") return "Space"
  if (k.length === 1) return k.toUpperCase()
  if (k.startsWith("Arrow")) return k.replace("Arrow", "")
  return k
}

async function apply(): Promise<void> {
  const accel = pending.value
  if (!/^(Ctrl|Alt|Shift|Super)\+/.test(accel)) {
    toast("至少要带一个修饰键（Ctrl/Alt/Shift/Win）", 4000)
    return
  }
  ipc.send("set-shortcut", accel)
  window.setTimeout(() => {
    if (state.cfg?.shortcut === accel) {
      saved.value = accel
      toast(`已改为 ${accel}`, 2500)
    }
  }, 600)
}

function reset(): void {
  pending.value = "Ctrl+Alt+L"
  void apply()
}

function onShortcutUpdated(_e: any, accel: string): void {
  saved.value = accel
  pending.value = ""
  toast(`快捷键已设为 ${accel}`, 2500)
}

function onShortcutFailed(_e: any, accel: string): void {
  toast(`${accel} 被别的程序占用了，换一个吧`, 4000)
}

onMounted(async () => {
  try {
    info.value = await ipc.invoke("app:info")
  } catch {}
  ipc.on("shortcut-updated", onShortcutUpdated)
  ipc.on("shortcut-update-failed", onShortcutFailed)
})

onBeforeUnmount(() => {
  ipc.removeListener("shortcut-updated", onShortcutUpdated)
  ipc.removeListener("shortcut-update-failed", onShortcutFailed)
})
</script>

<style scoped>
.shortcut-panel { display: flex; flex-direction: column; gap: 12px; }
.recorder {
  padding: 12px;
  border: 1px dashed #d6d6e6;
  border-radius: 10px;
  background: #fbfbfe;
  text-align: center;
  font-size: 13px;
  color: #5a5a72;
  cursor: pointer;
  outline: none;
  letter-spacing: 0.5px;
}
.recorder.recording {
  border-color: #8b93ff;
  background: #f0f2ff;
  color: #5c66e8;
  font-weight: 600;
}
.info-row {
  display: flex;
  gap: 10px;
  align-items: baseline;
  padding: 5px 0;
  font-size: 12px;
  color: #5a5a72;
}
.info-row > span:first-child { width: 62px; flex-shrink: 0; color: #8a8aa0; }
.path {
  font-size: 11px;
  color: #6a6a85;
  word-break: break-all;
  line-height: 1.5;
}
</style>
