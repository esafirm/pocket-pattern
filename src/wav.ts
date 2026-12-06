import { writeFileSync } from "node:fs"
import { stepDuration, steps, type Pattern } from "./pattern.ts"
import { createMixer, SAMPLE_RATE } from "./synth.ts"

export function renderWav(pattern: Pattern) {
  const mixer = createMixer()
  const boundaries = [0]
  let time = 0
  for (let step = 0; step < steps; step++) {
    time += stepDuration(pattern.bpm, pattern.swing, step)
    boundaries.push(Math.round(time * SAMPLE_RATE / 1000))
  }

  const length = boundaries[steps] * 2
  const wav = Buffer.alloc(44 + length)
  wav.write("RIFF", 0)
  wav.writeUInt32LE(36 + length, 4)
  wav.write("WAVEfmt ", 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(SAMPLE_RATE, 24)
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write("data", 36)
  wav.writeUInt32LE(length, 40)

  // Warm up one bar so the first samples include tails from the preceding loop.
  for (let pass = 0; pass < 2; pass++) {
    for (let step = 0; step < steps; step++) {
      mixer.mix(
        pattern.grid.map((row) => row[step]),
        pattern.muted,
        boundaries[step + 1] - boundaries[step],
        pattern.sounds,
        pattern.accents.map((row) => row[step]),
        pass === 0 ? null : wav,
        44 + boundaries[step] * 2,
      )
    }
  }
  return wav
}

export function exportWav(path: string, pattern: Pattern) {
  writeFileSync(path, renderWav(pattern), { flag: "wx" })
}
