<template>
  <div class="voice-panel">
    <div class="card">
      <div class="card-title"><span>让她说话</span></div>
      <label class="switch">
        <span>开启语音播报</span>
        <input v-model="ttsEnabled" type="checkbox" />
      </label>
      <div class="field">
        <div class="label"><span>合成引擎</span></div>
        <div class="seg">
          <button
            class="seg-item"
            :class="{ active: provider === 'sapi' }"
            @click="setProvider('sapi')"
          >
            系统语音（稳）
          </button>
          <button
            class="seg-item"
            :class="{ active: provider === 'edge' }"
            @click="setProvider('edge')"
          >
            Edge 在线（可能失败）
          </button>
        </div>
        <div class="hint">
          系统语音用 Windows 自带引擎，离线可用、秒出声；Edge 在线音色更好听，但微软最近在拦这类请求，失败会自动退回系统语音。
        </div>
      </div>

      <div v-if="provider === 'sapi'" class="field">
        <div class="label"><span>音色</span><span class="pill">{{ voices.length }} 个</span></div>
        <select v-model="voice" class="input" @change="save()">
          <option v-for="v in voices" :key="v" :value="v">{{ v }}</option>
        </select>
      </div>

      <div v-else class="field">
        <div class="label"><span>Edge 音色</span></div>
        <input v-model="edgeVoice" class="input" @change="save()" />
      </div>

      <div class="field">
        <div class="label"><span>音调</span><span class="pill">{{ pitch > 0 ? "+" : "" }}{{ pitch }}%</span></div>
        <input v-model.number="pitch" class="range" type="range" min="-40" max="40" step="2" @change="save()" />
      </div>
      <div class="field">
        <div class="label"><span>语速</span><span class="pill">{{ rate > 0 ? "+" : "" }}{{ rate }}%</span></div>
        <input v-model.number="rate" class="range" type="range" min="-30" max="40" step="2" @change="save()" />
      </div>

      <div class="row">
        <button class="btn2 primary" :disabled="testing" @click="testVoice">
          {{ testing ? "合成中…" : "试听一句" }}
        </button>
        <span class="hint">{{ testHint }}</span>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>听你说话</span></div>
      <label class="switch">
        <span>开启语音输入</span>
        <input v-model="asrEnabled" type="checkbox" @change="save()" />
      </label>
      <div class="field">
        <div class="label"><span>识别语言</span></div>
        <select v-model="asrLang" class="input" @change="save()">
          <option value="zh-CN">中文（普通话）</option>
          <option value="en-US">English (US)</option>
        </select>
      </div>
      <div class="hint">
        用的是 Windows 自带的语音识别引擎，离线、不用额外下载。点完麦克风后说一句话，再点一次结束。<br />
        全局快捷键 {{ state.cfg?.shortcut || "Ctrl+Alt+L" }} 可以在任何地方唤起录音。
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue"
import { state, saveCfg, listVoices, speakText, toast } from "../store"
import { VoicePlayer } from "../lib/voice"

const player = new VoicePlayer()

const ttsEnabled = ref(state.cfg?.tts?.enabled !== false)
const provider = ref(state.cfg?.tts?.provider || "sapi")
const voice = ref(state.cfg?.tts?.voice || "Microsoft Huihui Desktop")
const edgeVoice = ref(state.cfg?.tts?.edgeVoice || "zh-CN-XiaoxiaoNeural")
const pitch = ref(Number(state.cfg?.tts?.pitch ?? 18))
const rate = ref(Number(state.cfg?.tts?.rate ?? 8))
const voices = ref<string[]>([])
const testing = ref(false)
const testHint = ref("")

const asrEnabled = ref(state.cfg?.asr?.enabled !== false)
const asrLang = ref(state.cfg?.asr?.language || "zh-CN")

function setProvider(p: string): void {
  provider.value = p
  void save()
}

async function save(): Promise<void> {
  await saveCfg({
    tts: {
      enabled: ttsEnabled.value,
      provider: provider.value,
      voice: voice.value,
      edgeVoice: edgeVoice.value,
      pitch: pitch.value,
      rate: rate.value
    },
    asr: {
      enabled: asrEnabled.value,
      language: asrLang.value
    }
  })
}

async function testVoice(): Promise<void> {
  testing.value = true
  testHint.value = "正在合成…"
  try {
    await save()
    const text = `我是${state.cfg?.pet?.name || "小九"}，这样说话你喜欢吗？`
    const res = await speakText(text)
    if (!res?.ok) {
      testHint.value = `失败：${String(res?.error || "").slice(0, 40)}`
      toast("合成失败，看看是不是系统语音引擎出问题了", 5000)
      return
    }
    testHint.value = `来自 ${res.provider}`
    await player.playBase64(res.base64, res.mime)
  } catch (e: any) {
    testHint.value = `失败：${e?.message || e}`
  } finally {
    testing.value = false
  }
}

onMounted(async () => {
  try {
    voices.value = await listVoices()
    if (!voices.value.includes(voice.value) && voices.value.length) {
      voice.value = voices.value[0]
    }
  } catch {
    voices.value = [voice.value]
  }
})

onBeforeUnmount(() => {
  player.dispose()
})
</script>

<style scoped>
.voice-panel { display: flex; flex-direction: column; gap: 12px; }
</style>
