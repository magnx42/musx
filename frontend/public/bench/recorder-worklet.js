// Banc d'essai : enregistre plusieurs entrées (stéréo) et renvoie des blocs Float32 au thread
// principal. Chargé uniquement par le script du banc (jamais par l'app).
class BenchRecorder extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.inputsCount = options.numberOfInputs
    this.recording = false
    this.buffers = []
    this.frames = 0
    this.port.onmessage = (event) => {
      if (event.data === 'start') {
        this.recording = true
        this.startTime = currentTime
        this.port.postMessage({ type: 'started', time: currentTime })
      } else if (event.data === 'stop') {
        this.recording = false
        this.flush()
        this.port.postMessage({ type: 'stopped', time: currentTime, frames: this.frames })
      }
    }
  }

  flush() {
    if (this.buffers.length) this.port.postMessage({ type: 'chunk', buffers: this.buffers })
    this.buffers = []
  }

  process(inputs) {
    if (!this.recording) return true
    // Une trame = pour chaque entrée, canal gauche puis droit (mono dupliqué si besoin).
    const block = []
    for (let i = 0; i < this.inputsCount; i++) {
      const input = inputs[i]
      const left = input && input[0] ? input[0] : new Float32Array(128)
      const right = input && input[1] ? input[1] : left
      block.push(left.slice(), right.slice())
    }
    this.buffers.push(block)
    this.frames += 128
    if (this.buffers.length >= 375) this.flush() // ~1 s à 48 kHz
    return true
  }
}

registerProcessor('bench-recorder', BenchRecorder)
