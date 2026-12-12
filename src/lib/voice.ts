/** 语音播放（带实时音量，用来驱动口型）与麦克风录音 */

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64)
  const len = binary.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

export class VoicePlayer {
  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private timeData: Uint8Array = new Uint8Array(0)
  private raf = 0
  private source: AudioBufferSourceNode | null = null
  private smooth = 0
  private disposed = false

  /** 当前能量 0~1，外部每帧读取 */
  level = 0
  playing = false

  private async ensureContext(): Promise<AudioContext> {
    let ctx = this.ctx
    if (!ctx) {
      const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext
      ctx = new Ctor({ latencyHint: "interactive" }) as AudioContext
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = 0.5
      analyser.connect(ctx.destination)
      this.ctx = ctx
      this.analyser = analyser
      this.timeData = new Uint8Array(analyser.fftSize)
    }
    if (ctx.state === "suspended") {
      try {
        await ctx.resume()
      } catch {}
    }
    return ctx
  }

  private tick = () => {
    if (this.disposed) return
    if (this.analyser) {
      this.analyser.getByteTimeDomainData(this.timeData as any)
      let sum = 0
      for (let i = 0; i < this.timeData.length; i++) {
        const v = (this.timeData[i] - 128) / 128
        sum += v * v
      }
      const rms = Math.sqrt(sum / this.timeData.length)
      // 人声 RMS 通常 0.02~0.25，放大后映射到 0~1
      const target = this.playing ? Math.min(1, rms * 7.5) : 0
      this.smooth += (target - this.smooth) * 0.35
      this.level = this.smooth
    }
    this.raf = requestAnimationFrame(this.tick)
  }

  private startLoop(): void {
    if (this.raf) return
    this.raf = requestAnimationFrame(this.tick)
  }

  /** 播放一段 base64 音频，返回 Promise 在播放结束时 resolve */
  async playBase64(base64: string, mime: string): Promise<void> {
    const ctx = await this.ensureContext()
    const arrayBuffer = base64ToArrayBuffer(base64)
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0))

    this.stop()
    this.startLoop()

    return new Promise<void>((resolve) => {
      const src = ctx.createBufferSource()
      src.buffer = audioBuffer
      if (this.analyser) src.connect(this.analyser)
      else src.connect(ctx.destination)

      this.source = src
      this.playing = true
      src.onended = () => {
        this.playing = false
        this.source = null
        resolve()
      }
      try {
        src.start()
      } catch (e) {
        this.playing = false
        resolve()
      }
    })
  }

  stop(): void {
    this.playing = false
    if (this.source) {
      try {
        this.source.onended = null
        this.source.stop()
      } catch {}
      this.source = null
    }
  }

  dispose(): void {
    this.disposed = true
    this.stop()
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    try {
      this.ctx?.close()
    } catch {}
    this.ctx = null
  }
}

/** Float32 [-1,1] → 16kHz 单声道 16bit PCM WAV */
export function encodeWav16(samples: Float32Array, sampleRate = 16000): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
  }

  writeStr(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  writeStr(8, "WAVE")
  writeStr(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // 单声道
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, "data")
  view.setUint32(40, samples.length * 2, true)

  let offset = 44
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    offset += 2
  }
  return buffer
}

/** 麦克风录音 → 16kHz 单声道 WAV（喂给 Windows 语音识别引擎） */
export class MicRecorder {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: ScriptProcessorNode | null = null
  private chunks: Float32Array[] = []
  private total = 0
  active = false

  async start(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
    })
    const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext
    const ctx: AudioContext = new Ctor({ sampleRate: 16000 }) as AudioContext
    await ctx.resume()

    const sourceNode = ctx.createMediaStreamSource(stream)
    const node = ctx.createScriptProcessor(4096, 1, 1)

    this.stream = stream
    this.ctx = ctx
    this.node = node
    this.chunks = []
    this.total = 0

    node.onaudioprocess = (e) => {
      if (!this.active) return
      const data = e.inputBuffer.getChannelData(0)
      this.chunks.push(new Float32Array(data))
      this.total += data.length
    }

    sourceNode.connect(node)
    // 需要一个输出节点，否则部分环境不触发 onaudioprocess
    const gain = ctx.createGain()
    gain.gain.value = 0
    node.connect(gain)
    gain.connect(ctx.destination)

    this.active = true
  }

  async stop(): Promise<{ wav: ArrayBuffer; durationMs: number } | null> {
    if (!this.active) return null
    this.active = false

    const sampleRate = this.ctx?.sampleRate || 16000
    const merged = new Float32Array(this.total)
    let offset = 0
    for (const chunk of this.chunks) {
      merged.set(chunk, offset)
      offset += chunk.length
    }
    this.chunks = []

    this.cleanup()
    if (merged.length < sampleRate * 0.35) return null // 太短，忽略

    return {
      wav: encodeWav16(merged, sampleRate),
      durationMs: Math.round((merged.length / sampleRate) * 1000)
    }
  }

  cancel(): void {
    this.active = false
    this.chunks = []
    this.total = 0
    this.cleanup()
  }

  private cleanup(): void {
    try {
      this.node?.disconnect()
    } catch {}
    try {
      this.stream?.getTracks().forEach((t) => t.stop())
    } catch {}
    try {
      this.ctx?.close()
    } catch {}
    this.node = null
    this.stream = null
    this.ctx = null
  }
}
