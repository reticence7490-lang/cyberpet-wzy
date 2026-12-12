<template>
  <div class="brain-panel">
    <div class="card">
      <div class="card-title">
        <span>接口</span>
        <span class="pill" :class="{ ok: connected === true, bad: connected === false }">
          {{ connected === null ? "未测试" : connected ? "连接正常" : "连不上" }}
        </span>
      </div>

      <div class="field">
        <div class="label">
          <span>API Key</span>
          <span class="hint">{{ state.cfg?.llm?.hasKey ? "已保存" : "还没填" }}</span>
        </div>
        <div class="row">
          <input v-model="apiKey" class="input" type="password" placeholder="sk-...（Moonshot / 任意 OpenAI 兼容服务）" />
          <button class="btn2 primary" :disabled="!apiKey.trim()" @click="saveKey">保存</button>
        </div>
        <div class="hint">Key 只存在本机配置文件里，不会发给别人；打码显示是正常的。</div>
      </div>

      <div class="field">
        <div class="label"><span>接口地址</span></div>
        <input v-model="baseURL" class="input" @change="save()" placeholder="https://api.moonshot.cn/v1" />
      </div>

      <div class="field">
        <div class="label"><span>模型</span></div>
        <div class="seg" style="margin-bottom: 6px">
          <button
            v-for="m in MODEL_CHOICES"
            :key="m.id"
            class="seg-item"
            :class="{ active: model === m.id }"
            @click="pickModel(m.id)"
          >
            {{ m.label }}
          </button>
        </div>
        <input v-model="model" class="input" @change="save()" placeholder="也可以直接填模型名" />
      </div>

      <div class="field">
        <div class="label"><span>思考强度</span></div>
        <div class="seg">
          <button
            v-for="r in EFFORTS"
            :key="r"
            class="seg-item"
            :class="{ active: effort === r }"
            @click="pickEffort(r)"
          >
            {{ r }}
          </button>
        </div>
        <div class="hint">low 最快、最省；high / max 更聪明但会慢几秒。日常闲聊用 low 就够。</div>
      </div>

      <div class="row">
        <button class="btn2 primary" :disabled="testing" @click="test">
          {{ testing ? "测试中…" : "测试连接" }}
        </button>
        <span class="hint" :class="{ bad: testOk === false, ok: testOk === true }">{{ testMsg }}</span>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>行为</span></div>
      <div class="field">
        <div class="label"><span>一次最多操作几步</span><span class="pill">{{ maxToolRounds }} 轮</span></div>
        <input v-model.number="maxToolRounds" class="range" type="range" min="1" max="8" step="1" @change="save()" />
        <div class="hint">她翻文件、写文件算一次操作，太多轮容易绕不出来</div>
      </div>
      <div class="field">
        <div class="label"><span>记住最近多少条对话</span><span class="pill">{{ historyTurns }} 条</span></div>
        <input v-model.number="historyTurns" class="range" type="range" min="4" max="40" step="2" @change="save()" />
      </div>
      <div class="field">
        <div class="label"><span>自定义人设（可留空）</span></div>
        <textarea v-model="systemPrompt" class="input textarea" @change="save" placeholder="留空就用内置的小九人设"></textarea>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from "vue"
import { state, saveCfg, saveApiKey, testConnection, toast } from "../store"

const MODEL_CHOICES = [
  { id: "kimi-k3.1-pro-highspeed", label: "3.1 pro 高速" },
  { id: "kimi-k3.1-pro", label: "3.1 pro" },
  { id: "kimi-k3", label: "k3" }
]
const EFFORTS = ["low", "high", "max"]

const apiKey = ref("")
const baseURL = ref(state.cfg?.llm?.baseURL || "https://api.moonshot.cn/v1")
const model = ref(state.cfg?.llm?.model || "kimi-k3.1-pro-highspeed")
const effort = ref(state.cfg?.llm?.reasoningEffort || "low")
const maxToolRounds = ref(Number(state.cfg?.llm?.maxToolRounds ?? 4))
const historyTurns = ref(Number(state.cfg?.llm?.historyTurns ?? 12))
const systemPrompt = ref(state.cfg?.llm?.systemPrompt || "")
const connected = ref<boolean | null>(null)
const testing = ref(false)
const testMsg = ref("")
const testOk = ref<boolean | null>(null)

async function save(): Promise<void> {
  await saveCfg({
    llm: {
      baseURL: baseURL.value.trim(),
      model: model.value.trim(),
      reasoningEffort: effort.value,
      maxToolRounds: maxToolRounds.value,
      historyTurns: historyTurns.value,
      systemPrompt: systemPrompt.value
    }
  })
}

function pickModel(id: string): void {
  model.value = id
  void save()
}

function pickEffort(r: string): void {
  effort.value = r
  void save()
}

async function saveKey(): Promise<void> {
  await saveApiKey(apiKey.value.trim())
  if (apiKey.value.trim()) apiKey.value = ""
  connected.value = null
}

async function test(): Promise<void> {
  testing.value = true
  testMsg.value = "正在连接…"
  testOk.value = null
  try {
    await save()
    const res = await testConnection()
    connected.value = !!res.ok
    testOk.value = !!res.ok
    testMsg.value = String(res.message || "").slice(0, 80)
    toast(res.ok ? "接口通了" : `连不上：${String(res.message).slice(0, 40)}`, res.ok ? 2500 : 5000)
  } catch (e: any) {
    connected.value = false
    testOk.value = false
    testMsg.value = e?.message || String(e)
  } finally {
    testing.value = false
  }
}

onMounted(() => {
  if (!state.cfg?.llm?.hasKey) testMsg.value = "先把 API Key 填上"
})
</script>

<style scoped>
.brain-panel { display: flex; flex-direction: column; gap: 12px; }
.pill.ok { background: #e8f7ee; color: #14804a; }
.pill.bad { background: #ffecef; color: #c8364f; }
.hint.ok { color: #14804a; }
.hint.bad { color: #c8364f; }
</style>
