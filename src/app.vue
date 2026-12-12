<template>
  <PetView v-if="!isSettings" />

  <div v-else class="settings">
    <header class="titlebar">
      <div class="brand">
        <span class="dot"></span>
        <span class="brand-name">桌宠设置</span>
      </div>
      <div class="titlebar-actions">
        <button class="win-btn" title="最小化" @click="minimize">—</button>
        <button class="win-btn close" title="关闭" @click="closeWindow">✕</button>
      </div>
    </header>

    <nav class="nav">
      <button
        v-for="t in tabs"
        :key="t.key"
        class="nav-item"
        :class="{ active: tab === t.key }"
        @click="tab = t.key"
      >
        <span class="nav-icon">{{ t.icon }}</span>
        <span>{{ t.label }}</span>
      </button>
    </nav>

    <main class="content">
      <ChatPanel v-if="tab === 'chat'" />
      <ModelPanel v-else-if="tab === 'model'" />
      <VoicePanel v-else-if="tab === 'voice'" />
      <BrainPanel v-else-if="tab === 'brain'" />
      <FilePanel v-else-if="tab === 'files'" />
      <ShortcutPanel v-else-if="tab === 'shortcut'" />
    </main>

    <div v-if="state.toast" class="toast">{{ state.toast }}</div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from "vue"
import PetView from "./components/PetView.vue"
import ChatPanel from "./components/ChatPanel.vue"
import ModelPanel from "./components/ModelPanel.vue"
import VoicePanel from "./components/VoicePanel.vue"
import BrainPanel from "./components/BrainPanel.vue"
import FilePanel from "./components/FilePanel.vue"
import ShortcutPanel from "./components/ShortcutPanel.vue"
import { state, isSettings, initStore, ipc, closeWindow } from "./store"

const tab = ref<"chat" | "model" | "voice" | "brain" | "files" | "shortcut">("chat")

const tabs = [
  { key: "chat", icon: "💬", label: "聊天" },
  { key: "model", icon: "🐾", label: "形象" },
  { key: "voice", icon: "🔊", label: "声音" },
  { key: "brain", icon: "🧠", label: "大脑" },
  { key: "files", icon: "📁", label: "文件" },
  { key: "shortcut", icon: "⌨️", label: "按键" }
] as const

function minimize(): void {
  ipc.send("close-window")
}

onMounted(async () => {
  await initStore()
})
</script>

<style>
html, body, #app {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  background: transparent;
  overflow: hidden;
  font-family: "Microsoft YaHei UI", "PingFang SC", system-ui, -apple-system, sans-serif;
  -webkit-font-smoothing: antialiased;
}
</style>

<style scoped>
.settings {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100vw;
  height: 100vh;
  background: #f6f7fb;
  color: #2b2b3c;
  overflow: hidden;
}

.titlebar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 40px;
  padding: 0 8px 0 14px;
  background: #ffffff;
  border-bottom: 1px solid #ececf3;
  -webkit-app-region: drag;
  flex-shrink: 0;
}
.brand { display: flex; align-items: center; gap: 8px; }
.dot {
  width: 9px; height: 9px; border-radius: 50%;
  background: linear-gradient(135deg, #8b8bff, #ff8fb1);
}
.brand-name { font-size: 13px; font-weight: 600; letter-spacing: 0.3px; }
.titlebar-actions { display: flex; gap: 2px; -webkit-app-region: no-drag; }
.win-btn {
  width: 30px; height: 26px;
  border: none; border-radius: 7px;
  background: transparent;
  color: #6a6a80;
  font-size: 12px;
  cursor: pointer;
}
.win-btn:hover { background: #f0f0f6; }
.win-btn.close:hover { background: #ffe8ec; color: #d8445f; }

.nav {
  display: flex;
  gap: 2px;
  padding: 8px 10px;
  background: #ffffff;
  border-bottom: 1px solid #ececf3;
  flex-shrink: 0;
}
.nav-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 6px 2px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: #7a7a92;
  font-size: 11px;
  cursor: pointer;
  transition: all 0.15s;
}
.nav-icon { font-size: 15px; line-height: 1; }
.nav-item:hover { background: #f3f3fa; }
.nav-item.active { background: #eef0ff; color: #5c66e8; font-weight: 600; }

.content {
  flex: 1;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.content::-webkit-scrollbar { width: 8px; }
.content::-webkit-scrollbar-thumb { background: #dcdce8; border-radius: 4px; }

.toast {
  position: absolute;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  max-width: 380px;
  padding: 8px 14px;
  border-radius: 10px;
  background: rgba(35, 35, 55, 0.92);
  color: #fff;
  font-size: 12px;
  z-index: 99;
}
</style>

<style>
/* 面板共用样式 */
.card {
  background: #ffffff;
  border-radius: 13px;
  padding: 14px;
  box-shadow: 0 2px 12px rgba(40, 40, 70, 0.05);
}
.card-title {
  margin: 0 0 12px;
  font-size: 13px;
  font-weight: 700;
  color: #2b2b3c;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
}
.field:last-child { margin-bottom: 0; }
.label {
  font-size: 12px;
  font-weight: 600;
  color: #6a6a80;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.hint { font-size: 11.5px; color: #9a9ab0; line-height: 1.55; }
.row { display: flex; align-items: center; gap: 8px; }
.input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid #e3e3ee;
  border-radius: 9px;
  font-size: 12.5px;
  color: #2b2b3c;
  background: #fbfbfe;
  outline: none;
  font-family: inherit;
  transition: border-color 0.15s, background 0.15s;
}
.input:focus { border-color: #8b93ff; background: #fff; }
.textarea { resize: vertical; min-height: 74px; line-height: 1.55; }
.btn2 {
  border: none;
  border-radius: 9px;
  padding: 8px 14px;
  font-size: 12.5px;
  cursor: pointer;
  background: #eef0ff;
  color: #5c66e8;
  font-weight: 600;
  transition: filter 0.15s;
}
.btn2:hover:not(:disabled) { filter: brightness(0.96); }
.btn2.primary { background: #6d7bff; color: #fff; }
.btn2.ghost { background: #f0f0f6; color: #5a5a72; font-weight: 500; }
.btn2:disabled { opacity: 0.5; cursor: default; }
.switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 0;
  font-size: 12.5px;
  color: #4a4a60;
}
.switch input { width: 16px; height: 16px; accent-color: #6d7bff; cursor: pointer; margin: 0; }
.seg { display: flex; gap: 6px; flex-wrap: wrap; }
.seg-item {
  padding: 7px 11px;
  border-radius: 9px;
  border: 1px solid #e3e3ee;
  background: #fff;
  font-size: 12px;
  cursor: pointer;
  color: #5a5a72;
  transition: all 0.15s;
}
.seg-item.active { border-color: #8b93ff; background: #eef0ff; color: #5c66e8; font-weight: 600; }
.pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 20px;
  font-size: 11px;
  background: #f0f0f8;
  color: #6a6a85;
}
.range { width: 100%; accent-color: #6d7bff; margin: 2px 0; }
</style>
