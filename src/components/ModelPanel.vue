<template>
  <div class="model-panel">
    <div class="card">
      <div class="card-title">
        <span>形象</span>
        <span class="pill">{{ loadedName || "未加载" }}</span>
      </div>
      <div class="preview-wrap">
        <Live2DCanvas
          ref="canvasRef"
          class="preview"
          :width="212"
          :height="286"
          :model-name="modelName"
          :model-file="current.file"
          :scale-factor="scaleFactor"
          @loaded="loadedName = $event"
          @error="onError"
        />
      </div>
      <div class="seg" style="margin-bottom: 10px">
        <button
          v-for="m in MODEL_PRESETS"
          :key="m.name"
          class="seg-item"
          :class="{ active: m.name === modelName }"
          @click="pickModel(m.name)"
        >
          {{ m.label }}
        </button>
      </div>
      <div class="hint">{{ current.note }}</div>
    </div>

    <div class="card">
      <div class="card-title"><span>外观微调</span></div>
      <div class="field">
        <div class="label">
          <span>大小</span>
          <span class="pill">{{ scaleFactor.toFixed(2) }}×</span>
        </div>
        <input v-model.number="scaleFactor" class="range" type="range" min="0.5" max="1.8" step="0.02" />
        <div class="hint">太大会伸出窗口之外，改完看上面预览就行</div>
      </div>
      <div class="field">
        <div class="label"><span>名字</span></div>
        <input v-model="petName" class="input" placeholder="她叫什么" maxlength="12" />
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>表情试玩</span>
        <span class="pill">{{ exprCount }} 个可用</span>
      </div>
      <div class="seg" style="margin-bottom: 10px">
        <button class="seg-item" @click="testMotion">动一下</button>
        <button class="seg-item" @click="clearExpression">恢复默认</button>
      </div>
      <div class="seg">
        <button
          v-for="(name, i) in expressions"
          :key="name"
          class="seg-item"
          @click="testExpression(name)"
        >
          {{ i + 1 }}
        </button>
      </div>
      <div v-if="!exprCount" class="hint" style="margin-top: 8px">
        这个模型没有自带表情，只有基础待机
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from "vue"
import Live2DCanvas from "./Live2DCanvas.vue"
import { state, saveCfg, toast } from "../store"
import { MODEL_PRESETS, resolveModel } from "../config"

const canvasRef = ref<any>(null)
const loadedName = ref("")
const modelName = ref(state.cfg?.pet?.model || "MousseJiu1.0")
const scaleFactor = ref(Number(state.cfg?.pet?.scale || 0) > 0 ? Number(state.cfg.pet.scale) : 1)
const petName = ref(state.cfg?.pet?.name || "小九")
const expressions = ref<string[]>([])
let saveTimer: number | null = null

const current = computed(() => resolveModel(modelName.value))
const exprCount = computed(() => expressions.value.length)

async function pickModel(name: string): Promise<void> {
  modelName.value = name
  const preset = resolveModel(name)
  await saveCfg({ pet: { model: preset.name, modelFile: preset.file } })
}

async function saveAppearance(): Promise<void> {
  await saveCfg({ pet: { scale: scaleFactor.value, name: petName.value.trim() || "小九" } })
}

watch([scaleFactor, petName], () => {
  if (saveTimer) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => void saveAppearance(), 450)
})

watch(modelName, () => {
  window.setTimeout(refreshExpressions, 900)
})

function refreshExpressions(): void {
  const lm = canvasRef.value?.live2d
  const list = lm?.expressionNames?.() || []
  expressions.value = Array.isArray(list) ? list : []
}

function testExpression(name: string): void {
  canvasRef.value?.setExpression(name)
  window.setTimeout(() => canvasRef.value?.clearExpression(), 4000)
}

function testMotion(): void {
  const lm = canvasRef.value?.live2d
  if (!lm) return
  if (!lm.motionGroups().length) {
    toast("这个模型没有动作，只有呼吸和口型", 3000)
    return
  }
  lm.randomMotion()
}

function clearExpression(): void {
  canvasRef.value?.clearExpression()
}

function onError(msg: string): void {
  toast(`模型加载失败：${msg.slice(0, 50)}`, 5000)
}

onMounted(() => {
  window.setTimeout(refreshExpressions, 1200)
})
</script>

<style scoped>
.model-panel { display: flex; flex-direction: column; gap: 12px; }
.preview-wrap {
  display: flex;
  justify-content: center;
  margin: -6px 0 10px;
  border-radius: 12px;
  background: radial-gradient(circle at 50% 40%, #f4f5ff 0%, #eceef8 100%);
  overflow: hidden;
}
.preview { width: 212px; height: 286px; }
</style>
