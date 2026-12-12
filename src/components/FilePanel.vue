<template>
  <div class="file-panel">
    <div class="card">
      <div class="card-title"><span>她的工作区</span></div>
      <div class="field">
        <div class="label"><span>根目录</span></div>
        <input v-model="root" class="input" spellcheck="false" @change="save" />
        <div class="row" style="margin-top: 6px">
          <button class="btn2 ghost" @click="openRoot">打开这个文件夹</button>
          <button class="btn2 ghost" @click="resetRoot">恢复默认</button>
        </div>
      </div>
      <div class="hint">
        所有读写都锁在这个目录里面，越界的路径会被直接拒绝（软链接也绕不出去）。
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>权限</span></div>
      <label class="switch">
        <span>允许她改文件（关闭后只能看）</span>
        <input v-model="allowWrite" type="checkbox" @change="save" />
      </label>
      <label class="switch">
        <span>每次操作前都问一句</span>
        <input v-model="requireConfirm" type="checkbox" @change="save" />
      </label>
      <div class="hint">
        关掉"每次都问"之后她可以连续操作，但危险操作（删除）还是会先问你。删除是丢进回收站，不是彻底抹掉。
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>最近的操作</span>
        <button class="btn2 ghost" @click="refresh">刷新</button>
      </div>
      <div v-if="!logs.length" class="hint">这次还没碰过文件</div>
      <div v-for="(l, i) in logs" :key="i" class="log" :class="l.status">
        <span class="log-icon">{{ l.status === "running" ? "…" : l.status === "ok" ? "✓" : "✕" }}</span>
        <span class="log-name">{{ l.name }}</span>
        <span class="log-msg">{{ l.message || "" }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onBeforeUnmount } from "vue"
import { state, saveCfg, openRootFolder, ipc } from "../store"

const root = ref(state.cfg?.files?.root || "")
const allowWrite = ref(state.cfg?.files?.allowWrite !== false)
const requireConfirm = ref(state.cfg?.files?.requireConfirm !== false)

const logs = computed(() => (state.logs || []).slice().reverse().slice(0, 12))

async function save(): Promise<void> {
  await saveCfg({
    files: {
      root: root.value.trim(),
      allowWrite: allowWrite.value,
      requireConfirm: requireConfirm.value
    }
  })
}

function resetRoot(): void {
  root.value = ""
  void save()
}

async function openRoot(): Promise<void> {
  await save()
  await openRootFolder()
}

async function refresh(): Promise<void> {
  state.logs = (await ipc.invoke("conv:logs")) || []
}

onBeforeUnmount(() => {
  // 离开面板时把改动落地
  void save()
})
</script>

<style scoped>
.file-panel { display: flex; flex-direction: column; gap: 12px; }
.log {
  display: flex;
  gap: 8px;
  align-items: baseline;
  padding: 6px 0;
  font-size: 12px;
  color: #4a4a60;
  border-top: 1px dashed #f0f0f6;
}
.log:first-of-type { border-top: none; }
.log-icon { width: 14px; flex-shrink: 0; text-align: center; color: #9a9ab0; }
.log.ok .log-icon { color: #14804a; }
.log.fail .log-icon { color: #c8364f; }
.log-name { font-weight: 600; flex-shrink: 0; }
.log-msg {
  color: #8a8aa0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
