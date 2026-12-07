import { spawn, type ChildProcess } from "node:child_process"

export const SAMPLE_RATE = 48000
const TAU = 2 * Math.PI

function synthesize(track: number, variant: number) {
  const alternate = variant === 1
  const duration = (alternate ? [0.14, 0.10, 0.28, 0.20] : [0.27, 0.17, 0.065, 0.23])[track]
  const samples = new Float32Array(Math.floor(SAMPLE_RATE * duration))
  let noiseState = 12345 + track * 97
  let phase = 0
  let previousNoise = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / SAMPLE_RATE
    noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0
    const noise = noiseState / 2147483648 - 1
    const fade = Math.min(1, i / 32, (samples.length - i) / 240)
    let value = 0
    if (track === 0) {
      phase += TAU * ((alternate ? 62 : 46) + 122 * Math.exp(-t * 76)) / SAMPLE_RATE
      value = (Math.sin(phase) * 0.76 + noise * (alternate ? 0.22 : 0.08) * Math.exp(-t * 170)) * Math.exp(-t * (alternate ? 27 : 13))
    } else if (track === 1) {
      const burst = Math.exp(-(t % (alternate ? 0.007 : 0.012)) * 165) * Math.exp(-t * (alternate ? 49 : 28))
      value = (noise * 0.39 + Math.sin(TAU * 173 * t) * 0.13) * burst
    } else if (track === 2) {
      value = (noise - previousNoise) * 0.17 * Math.exp(-t * (alternate ? 14 : 68))
    } else {
      const fundamental = Math.sin(TAU * 65.406 * t)
      const overtone = Math.sin(TAU * 130.812 * t) * 0.25
      value = ((alternate ? Math.tanh(fundamental * 4) : fundamental) + overtone) * 0.33 * Math.exp(-t * 16)
    }
    previousNoise = noise
    samples[i] = value * fade
  }
  return samples
}

const sampleCache: Float32Array[][] = [[], [], [], []]

function soundSamples(track: number, variant: number) {
  if (!sampleCache[track][variant]) sampleCache[track][variant] = synthesize(track, variant)
  return sampleCache[track][variant]
}

function audioPlayer() {
  return spawn("ffplay", [
    "-nodisp", "-autoexit", "-loglevel", "error", "-volume", "65",
    "-probesize", "32", "-analyzeduration", "0", "-f", "s16le",
    "-ar", "48000", "-ch_layout", "mono", "-i", "pipe:0",
  ], { stdio: ["pipe", "ignore", "ignore"] })
}

export function createMixer() {
  const voices: Float32Array[] = [new Float32Array(0), new Float32Array(0), new Float32Array(0), new Float32Array(0)]
  const positions = [-1, -1, -1, -1]
  const gains = [1, 1, 1, 1]

  function mix(hits: boolean[], muted: boolean[], frames: number, sounds: number[], accents: boolean[], pcm: Buffer | null, byteOffset = 0) {
    const scope = new Float32Array(64)
    for (let track = 0; track < hits.length; track++) {
      if (muted[track]) positions[track] = -1
      else if (hits[track]) {
        voices[track] = soundSamples(track, sounds[track])
        positions[track] = 0
        gains[track] = accents[track] ? 1.2 : 0.8
      }
    }
    for (let i = 0; i < frames; i++) {
      let value = 0
      for (let track = 0; track < voices.length; track++) {
        const cursor = positions[track]
        if (cursor < 0) continue
        const voice = voices[track]
        value += voice[cursor] * gains[track]
        positions[track] = cursor + 1 < voice.length ? cursor + 1 : -1
      }
      if (pcm) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), byteOffset + i * 2)
      const bucket = Math.floor(i * scope.length / frames)
      if (Math.abs(value) > Math.abs(scope[bucket])) scope[bucket] = value
    }
    return scope
  }

  return { mix, reset: () => { positions.fill(-1) } }
}

export function createSynth() {
  const mixer = createMixer()
  let preview: ChildProcess | null = null
  let player: ChildProcess | null = null
  let status = "Sound off"
  let blocked = false

  function stopAudition() {
    preview?.kill()
    preview = null
  }

  function stop() {
    stopAudition()
    player?.kill()
    player = null
    blocked = false
    status = "Sound off"
    mixer.reset()
  }

  function start() {
    if (player) return
    const child = audioPlayer()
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

  function auditionPcm(pcm: Buffer) {
    stopAudition()
    const child = audioPlayer()
    preview = child
    function finish() {
      if (preview === child) preview = null
    }
    child.on("error", finish)
    child.on("exit", finish)
    child.stdin?.on("error", finish)
    child.stdin?.end(pcm)
  }

  function audition(track: number, variant: number) {
    const samples = soundSamples(track, variant)
    const pcm = Buffer.allocUnsafe(samples.length * 2)
    for (let i = 0; i < samples.length; i++) {
      pcm.writeInt16LE(Math.round(samples[i] * 32767), i * 2)
    }
    auditionPcm(pcm)
  }

  function mix(hits: boolean[], muted: boolean[], frames: number, sounds: number[], accents: boolean[]) {
    const pcm = player ? Buffer.allocUnsafe(frames * 2) : null
    const scope = mixer.mix(hits, muted, frames, sounds, accents, pcm)
    if (pcm && player?.stdin) blocked = !player.stdin.write(pcm)
    return scope
  }

  return { start, stop, mix, audition, auditionPcm, stopAudition, ready: () => !blocked, status: () => status }
}
