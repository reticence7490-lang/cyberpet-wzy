<template>
  <div ref="containerRef" class="live2d-container"></div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from "vue"
import { PixiManager, Live2DManager } from "../live2d"

const props = withDefaults(defineProps<{
  width?: number
  height?: number
  modelName?: string
  modelFile?: string
  /** 相对自适应大小的缩放倍数 */
  scaleFactor?: number
  offsetX?: number
  offsetY?: number
  debugCanvasBg?: boolean
}>(), {
  width: 320,
  height: 420,
  modelName: "MousseJiu1.0",
  modelFile: "moussejiu1.model3.json",
  scaleFactor: 1,
  offsetX: 0,
  offsetY: 0.02
})

const emit = defineEmits<{
  (e: "loaded", name: string): void
  (e: "error", err: string): void
}>()

const containerRef = ref<HTMLDivElement>()
const pixiVal = ref<PixiManager | null>(null)
const live2dVal = ref<Live2DManager | null>(null)

async function load(name: string): Promise<void> {
  const lm = live2dVal.value
  if (!lm || !name) return
  try {
    await lm.loadModel(name, {
      modelFile: props.modelFile,
      scaleFactor: props.scaleFactor,
      offsetX: props.offsetX,
      offsetY: props.offsetY
    })
    lm.resetGaze()
    emit("loaded", name)
  } catch (e: any) {
    console.error("Live2D load failed:", e)
    emit("error", e?.message || String(e))
  }
}

onMounted(async () => {
  if (!containerRef.value) return
  const pm = new PixiManager(containerRef.value, props.width, props.height, props.debugCanvasBg)
  pixiVal.value = pm
  const lm = new Live2DManager(pm)
  live2dVal.value = lm
  await load(props.modelName)
})

watch(() => [props.modelName, props.modelFile], () => load(props.modelName))

watch(() => props.scaleFactor, (f) => live2dVal.value?.setScaleFactor(f ?? 1))

watch(() => [props.width, props.height], ([w, h]) => {
  if (w && h) {
    pixiVal.value?.resize(w, h)
    live2dVal.value?.fitToCanvas()
  }
})

onBeforeUnmount(() => {
  live2dVal.value?.destroy()
  pixiVal.value?.destroy()
  live2dVal.value = null
  pixiVal.value = null
})

function resize(w: number, h: number): void {
  pixiVal.value?.resize(w, h)
  live2dVal.value?.fitToCanvas()
}

defineExpose({
  get live2d() { return live2dVal.value },
  get pixi() { return pixiVal.value },
  resize,
  reload: () => load(props.modelName),
  setMouthOpen: (v: number) => live2dVal.value?.setMouthOpen(v),
  setExpression: (name: string) => live2dVal.value?.setExpression(name),
  clearExpression: () => live2dVal.value?.clearExpression(),
  playMotion: () => live2dVal.value?.randomMotion(),
  lookAt: (x: number, y: number) => live2dVal.value?.lookAt(x, y),
  resetGaze: () => live2dVal.value?.resetGaze(),
  containsPoint: (x: number, y: number) => live2dVal.value?.containsPoint(x, y) ?? false,
  getModelRect: () => live2dVal.value?.modelRect() ?? null
})
</script>

<style scoped>
.live2d-container {
  width: 100%;
  height: 100%;
  position: relative;
  z-index: 0;
  -webkit-app-region: no-drag;
}
.live2d-container :deep(canvas) {
  pointer-events: none;
}
</style>
