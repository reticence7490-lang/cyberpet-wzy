<template>
  <div class="chat">
    <div ref="listRef" class="list">
      <div v-if="!displayConversation.length" class="empty">
        <div class="empty-emoji">🐾</div>
        <div>还没聊过天，说点什么吧</div>
        <div class="hint" style="margin-top: 6px">她也能帮你整理文件，比如「在桌宠工作区建个笔记本目录」</div>
      </div>

      <div v-for="(m, i) in displayConversation" :key="i" class="msg" :class="m.role">
        <div class="avatar">{{ m.role === "user" ? "我" : "九" }}</div>
        <div class="body">
          <div class="text">{{ m.text }}</div>
          <div v-if="m.emotion" class="emo">{{ m.emotion }}</div>
        </div>
      </div>

      <div v-if="state.busy || state.streamText" class="msg assistant">
        <div class="avatar">九</div>
        <div class="body">
          <div class="text">{{ state.streamText || "……" }}</div>
          <div class="emo">{{ runningTool || "思考中" }}</div>
        </div>
      </div>
    </div>

    <div v-if="state.confirm" class="confirm-box">
      <div class="confirm-head">她请求操作文件</div>
      <div class="confirm-title">{{ state.confirm.title }}</div>
      <pre class="confirm-detail">{{ state.confirm.detail }}</pre>
      <div class="row" style="justify-content: flex-end">
        <button class="btn2 ghost" @click="replyConfirm(false)">不要</button>
        <button class="btn2 primary" @click="replyConfirm(true)">可以</button>
      </div>
    </div>

    <div class="composer">
      <textarea
        v-model="draft"
        class="input textarea"
        placeholder="回车发送，Shift + 回车换行"
        @keydown.enter.exact.prevent="submit"
      ></textarea>
      <div class="composer-actions">
        <button class="btn2 ghost" @click="clearConversation">清空</button>
        <button class="btn2 ghost" :class="{ rec: state.listening }" @click="toggleMic">
          {{ state.listening ? "停止录音" : "🎤 说话" }}
        </button>
        <button v-if="state.busy" class="btn2 ghost" @click="abortMessage">停止生成</button>
        <button class="btn2 primary" :disabled="!draft.trim() || state.busy" @click="submit">发送</button>
      </div>
      <div class="hint status" :class="{ err: !!state.lastError }">{{ hintLine }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from "vue"
import {
  state,
  displayConversation,
  sendMessage,
  abortMessage,
  clearConversation,
  replyConfirm,
  recognizeWav,
  toast
} from "../store"
import { MicRecorder } from "../lib/voice"

const draft = ref("")
const listRef = ref<HTMLDivElement | null>(null)
const mic = new MicRecorder()
let micTimer: number | null = null

const runningTool = computed(() => {
  const running = (state.logs || []).find((l) => l.status === "running")
  return running ? `正在${toolLabel(running.name)}` : ""
})

const hintLine = computed(() => {
  if (state.lastError) return `出错了：${state.lastError}`
  if (state.listening) return "正在录你的声音，再点一次结束"
  if (state.busy) return runningTool.value || "她正在想"
  return `当前模型：${state.cfg?.llm?.model || "-"}`
})

function toolLabel(name: string): string {
  const map: Record<string, string> = {
    list_dir: "看目录",
    read_file: "读文件",
    write_file: "写文件",
    append_file: "追加内容",
    make_dir: "建目录",
    move_path: "移动文件",
    delete_path: "删东西",
    search_files: "翻文件",
    open_path: "打开文件夹"
  }
  return map[name] || name
}

function scrollToBottom(): void {
  nextTick(() => {
    const el = listRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

watch(() => [state.conversation.length, state.streamText], scrollToBottom)

async function submit(): Promise<void> {
  const text = draft.value.trim()
  if (!text) return
  draft.value = ""
  scrollToBottom()
  await sendMessage(text)
}

async function toggleMic(): Promise<void> {
  if (state.listening) {
    await finishMic()
    return
  }
  try {
    await mic.start()
    state.listening = true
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
    toast("没听到声音", 3000)
    return
  }
  const res = await recognizeWav(out.wav)
  if (!res?.ok) {
    toast(`识别失败：${String(res?.error || "").slice(0, 50)}`, 5000)
    return
  }
  const text = String(res.text || "").trim()
  if (!text) {
    toast("没听清，再说一次？", 3000)
    return
  }
  draft.value = text
  await sendMessage(text)
  draft.value = ""
}

onMounted(() => {
  scrollToBottom()
})

onBeforeUnmount(() => {
  mic.cancel()
  if (micTimer) window.clearTimeout(micTimer)
  state.listening = false
})
</script>

<style scoped>
.chat {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  min-height: 0;
}
.list {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 4px 2px 8px;
  min-height: 220px;
}
.list::-webkit-scrollbar { width: 8px; }
.list::-webkit-scrollbar-thumb { background: #dcdce8; border-radius: 4px; }

.empty {
  margin: auto;
  text-align: center;
  color: #8a8aa0;
  font-size: 12.5px;
  line-height: 1.7;
}
.empty-emoji { font-size: 26px; margin-bottom: 6px; }

.msg { display: flex; gap: 8px; align-items: flex-start; }
.msg.user { flex-direction: row-reverse; }
.avatar {
  flex-shrink: 0;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  color: #fff;
  background: linear-gradient(135deg, #9aa2b1, #c3c9d6);
}
.msg.assistant .avatar { background: linear-gradient(135deg, #8b8bff, #ff9fbc); }
.body { max-width: 78%; display: flex; flex-direction: column; gap: 3px; }
.msg.user .body { align-items: flex-end; }
.text {
  padding: 9px 12px;
  border-radius: 12px;
  background: #fff;
  font-size: 12.8px;
  line-height: 1.6;
  color: #33334a;
  white-space: pre-wrap;
  word-break: break-word;
  box-shadow: 0 1px 6px rgba(40, 40, 70, 0.06);
}
.msg.user .text { background: #eef0ff; color: #3b3f6b; }
.emo { font-size: 10.5px; color: #a0a0b8; padding: 0 4px; }

.confirm-box {
  border: 1px solid #ffd9e2;
  background: #fff7f9;
  border-radius: 12px;
  padding: 12px;
}
.confirm-head { font-size: 11px; color: #d8445f; font-weight: 700; margin-bottom: 6px; }
.confirm-title { font-size: 12.5px; color: #33334a; font-weight: 600; }
.confirm-detail {
  margin: 6px 0 10px;
  max-height: 120px;
  overflow: auto;
  font-size: 11.5px;
  line-height: 1.5;
  color: #5a5a72;
  white-space: pre-wrap;
  word-break: break-all;
  font-family: Consolas, monospace;
}

.composer {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 13px;
  background: #fff;
  box-shadow: 0 2px 12px rgba(40, 40, 70, 0.06);
}
.composer-actions { display: flex; gap: 6px; }
.composer-actions .btn2:last-child { margin-left: auto; }
.btn2.rec { background: #ffe8ec; color: #d8445f; }
.status { padding-top: 2px; }
.status.err { color: #d8445f; }
</style>
