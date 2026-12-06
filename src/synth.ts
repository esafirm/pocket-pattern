import { spawn, type ChildProcess } from "node:child_process"

export const SAMPLE_RATE = 48000
const TAU = 2 * Math.PI

function synthesize() {
  const voices: Float32Array[] = []
  let noiseState = 12345
  for (let track = 0; track < 4; track++) {
    const duration = [0.27, 0.17, 0.065, 0.23][track]
    const samples = new Float32Array(Math.floor(SAMPLE_RATE * duration))
    let phase = 0
    let previousNoise = 0
    for (let i = 0; i < samples.length; i++) {
      const t = i / SAMPLE_RATE
      noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0
      const noise = noiseState / 2147483648 - 1
      const fade = Math.min(1, i / 32, (samples.length - i) / 240)
      let value = 0
      if (track === 0) {
        phase += TAU * (46 + 122 * Math.exp(-t * 76)) / SAMPLE_RATE
        value = (Math.sin(phase) * 0.76 + noise * 0.08 * Math.exp(-t * 170)) * Math.exp(-t * 13)
      } else if (track === 1) {
        const burst = Math.exp(-(t % 0.012) * 165) * Math.exp(-t * 28)
        value = (noise * 0.39 + Math.sin(TAU * 173 * t) * 0.13) * burst
      } else if (track === 2) {
        value = (noise - previousNoise) * 0.17 * Math.exp(-t * 68)
      } else {
        value = (Math.sin(TAU * 65.406 * t) + Math.sin(TAU * 130.812 * t) * 0.25) * 0.33 * Math.exp(-t * 16)
      }
      previousNoise = noise
      samples[i] = value * fade
    }
    voices.push(samples)
  }
  return voices
}

export function createSynth() {
  let voices: Float32Array[] = []
  const positions = [-1, -1, -1, -1]
  let player: ChildProcess | null = null
  let status = "Sound off"
  let blocked = false

  function stop() {
    player?.kill()
    player = null
    blocked = false
    status = "Sound off"
    positions.fill(-1)
  }

  function start() {
    if (player) return
    const child = spawn("ffplay", [
      "-nodisp", "-autoexit", "-loglevel", "error", "-volume", "65",
      "-probesize", "32", "-analyzeduration", "0", "-f", "s16le",
      "-ar", "48000", "-ch_layout", "mono", "-i", "pipe:0",
    ], { stdio: ["pipe", "ignore", "ignore"] })
    player = child
    status = "Sound on"
    function unavailable() {
      if (player !== child) return
      stop()
      status = "Sound unavailable (check ffplay)"
    }
    child.on("error", unavailable)
    child.on("exit", unavailable)
    child.stdin?.on("error", unavailable)
    child.stdin?.on("drain", () => {
      if (player === child) blocked = false
    })
  }

  function mix(hits: boolean[], muted: boolean[], ms: number) {
    if (voices.length === 0) voices = synthesize()
    const frames = Math.round(ms * SAMPLE_RATE / 1000)
    const pcm = player && !blocked ? Buffer.allocUnsafe(frames * 2) : null
    const scope = new Float32Array(64)
    for (let track = 0; track < hits.length; track++) {
      if (muted[track]) positions[track] = -1
      else if (hits[track]) positions[track] = 0
    }
    for (let i = 0; i < frames; i++) {
      let value = 0
      for (let track = 0; track < voices.length; track++) {
        const cursor = positions[track]
        if (cursor < 0) continue
        const voice = voices[track]
        value += voice[cursor]
        positions[track] = cursor + 1 < voice.length ? cursor + 1 : -1
      }
      if (pcm) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), i * 2)
      const bucket = Math.floor(i * scope.length / frames)
      if (Math.abs(value) > Math.abs(scope[bucket])) scope[bucket] = value
    }
    if (pcm && player?.stdin) blocked = !player.stdin.write(pcm)
    return scope
  }

  return { start, stop, mix, status: () => status }
}
