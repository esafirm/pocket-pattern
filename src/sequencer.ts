import { definePrimitive, text, type Frame, type Key, type RootFunction, type RootProps } from "tui"
import { createSynth } from "./synth.ts"

const tracks = ["kick", "clap", "hat", "bass"]
const colors = ["#F1A5CB", "#FFCE83", "#A2D9AB", "#A8BAFF"] as const
const ink = "#EBE9F7"
const mutedInk = "#AAA8C1"
const rule = "#696783"
const panel = "#24233B"
const presets = [
  { name: "Night drive", bpm: 124, swing: 54, rows: [[1, 5, 9, 13], [5, 13], [3, 7, 11, 15], [1, 7, 10, 15]] },
  { name: "Broken signal", bpm: 108, swing: 58, rows: [[1, 4, 11], [5, 13, 16], [1, 3, 7, 9, 12, 15], [1, 6, 10, 14]] },
  { name: "Empty tape", bpm: 120, swing: 50, rows: [[], [], [], []] },
]
const steps = 16
const commands = [
  "pattern [track, ...steps]: replace a track using step numbers 1–16. Pass only the track to clear it.",
  "tempo [bpm]: set 40–240 BPM.",
  "swing [percent]: set 50–75% swing.",
  "transport [play | pause]: start or pause playback.",
]

function parseInteger(value: string, min: number, max: number) {
  if (!/^\d+$/.test(value)) return -1
  const number = Number(value)
  return number >= min && number <= max ? number : -1
}

export function createSequencer(sound = false) {
  const synth = createSynth()
  let grid: boolean[][] = []
  const muted = [false, false, false, false]
  let bpm = 124
  let swing = 54
  let preset = 0
  let track = 0
  let column = 0
  let playing = false
  let playhead = -1
  let due = 0
  let scope = new Float32Array(64)
  let lastEdit = ""
  let scopeStart = 0
  let stepMs = 120
  let soundEnabled = sound

  function load(index: number) {
    preset = index
    const selected = presets[index]
    bpm = selected.bpm
    swing = selected.swing
    grid = selected.rows.map((row) => Array.from({ length: steps }, (_, i) => row.includes(i + 1)))
    muted.fill(false)
  }
  load(0)

  function play(value: boolean) {
    if (playing === value) return
    playing = value
    playhead = -1
    due = 0
    if (playing && soundEnabled) synth.start()
    if (!playing) synth.stop()
  }

  function advance(now: number) {
    if (!playing || now < due) return
    if (due === 0 || now - due > 250) due = now
    playhead = (playhead + 1) % steps
    const share = playhead % 2 === 0 ? swing : 100 - swing
    stepMs = 30000 / bpm * share / 100
    scope = synth.mix(grid.map((row) => row[playhead]), muted, stepMs)
    scopeStart = now
    due += stepMs
  }

  function padWidth(frame: Frame) {
    return Math.min(4, Math.floor((frame.rect.columns - 12) / steps))
  }

  function view(frame: Frame) {
    Sequencer.Root(frame, { id: "sequencer", label: "Pocket Pattern", session }, () => {
      advance(frame.time)
      if (playing) frame.animate()
      const width = padWidth(frame)
      text(frame, 2, 1, "Pocket Pattern", { bold: true, fg: ink })
      if (width < 2 || frame.rect.rows < 16) {
        text(frame, 2, 3, "Resize to at least 44 columns × 16 rows.", { fg: mutedInk })
        return
      }

      const start = 10
      const end = start + width * steps
      const dot = "─".repeat(end - 2)
      const bar = (y: number, label: string) => {
        text(frame, 2, y, dot, { fg: rule })
        text(frame, 3, y, " " + label + " ", { fg: mutedInk, bg: panel })
      }
      text(frame, Math.max(18, end - 25), 1, `${bpm} BPM  /  ${swing}% swing`, { fg: mutedInk })
      bar(3, `${playing ? "▶ Playing" : "■ Paused"}  /  ${presets[preset].name}`)

      const fade = playing ? Math.max(0.18, 1 - (frame.time - scopeStart) / stepMs) : 0
      for (let x = 2; x < end; x++) {
        const sample = scope[Math.floor((x - 2) * scope.length / (end - 2))]
        const y = 5 - Math.round(Math.max(-1, Math.min(1, sample)) * 1.9 * fade)
        text(frame, x, 5, "·", { fg: rule })
        if (fade > 0 && Math.abs(sample) > 0.02) text(frame, x, y, "▪", { fg: colors[2] })
      }

      bar(8, `Steps  /  ${playhead < 0 ? "–" : playhead + 1} of 16`)
      for (let i = 0; i < steps; i++) {
        const x = start + i * width
        const label = i === playhead ? "▾" : i % 4 === 0 ? String(i + 1) : "·"
        text(frame, x, 9, label, { fg: i === playhead ? ink : mutedInk, bold: i === playhead })
      }
      for (let row = 0; row < tracks.length; row++) {
        text(frame, 2, 10 + row, (muted[row] ? "× " : "  ") + tracks[row], { fg: muted[row] ? mutedInk : colors[row] })
        for (let i = 0; i < steps; i++) {
          const selected = row === track && i === column
          const active = grid[row][i] && !muted[row]
          const glyph = grid[row][i] ? "■" : "·"
          const bg = selected ? (active ? colors[row] : mutedInk) : i === playhead ? "#464460" : panel
          text(frame, start + i * width, 10 + row, glyph + " ".repeat(width - 1), {
            fg: selected ? panel : active ? colors[row] : mutedInk, bg,
          })
        }
      }
      if (frame.rect.rows === 16) {
        text(frame, 2, 15, "Space play  Enter step  M mute  Q quit", { fg: mutedInk })
        return
      }
      text(frame, 2, 15, frame.rect.columns < 64 ? "Space play  Enter step  M mute  P preset  Q quit" :
        "Space play  Enter step  M mute  P preset  A audio  Q quit", { fg: mutedInk })
      const soundState = !playing && soundEnabled ? "Sound armed" : synth.status()
      text(frame, 2, 16, soundState, { fg: mutedInk })
      text(frame, 2, 18, lastEdit || "MCP / Prompt from a connected client", { fg: colors[2] })
      if (frame.rect.rows > 17) {
        text(frame, 2, 17, "←↑↓→ move   +/− tempo   [/] swing", { fg: mutedInk })
      }
    })
  }

  function keys(key: Key, frame: Frame) {
    if (key.ctrl || key.alt) return false
    if (key.name === "left") column = (column + steps - 1) % steps
    else if (key.name === "right") column = (column + 1) % steps
    else if (key.name === "up") track = (track + tracks.length - 1) % tracks.length
    else if (key.name === "down") track = (track + 1) % tracks.length
    else if (key.name === "enter") grid[track][column] = !grid[track][column]
    else if (key.name === "mouse" && key.mouse?.action === "press" && key.mouse.button === "left") {
      const width = padWidth(frame)
      const clicked = width > 0 ? Math.floor((key.mouse.x - 10) / width) : -1
      const row = key.mouse.y - 10
      if (frame.rect.rows < 16 || width < 2 || row < 0 || row >= tracks.length || clicked >= steps) return false
      if (clicked < 0) {
        if (key.mouse.x < 2 || key.mouse.x > 8) return false
        muted[row] = !muted[row]
      } else {
        track = row
        column = clicked
        grid[track][column] = !grid[track][column]
      }
    } else if (key.name !== "char") return false
    else if (key.base === "space") play(!playing)
    else if (key.base === "m") muted[track] = !muted[track]
    else if (key.base === "p") load((preset + 1) % presets.length)
    else if (key.text === "+" || key.text === "=") bpm = Math.min(240, bpm + 1)
    else if (key.text === "-") bpm = Math.max(40, bpm - 1)
    else if (key.text === "[") swing = Math.max(50, swing - 1)
    else if (key.text === "]") swing = Math.min(75, swing + 1)
    else if (key.base === "a") {
      soundEnabled = !soundEnabled
      if (playing && soundEnabled) synth.start()
      else synth.stop()
    } else return false
    lastEdit = ""
    return true
  }

  function describe(frame: Frame) {
    const state: Record<string, string | number | boolean | string[]> = {
      bpm, swing, playing, step: playhead + 1, preset: presets[preset].name,
      muted: tracks.filter((_, row) => muted[row]),
      commands,
    }
    for (let row = 0; row < tracks.length; row++) {
      state[tracks[row]] = grid[row].flatMap((on, i) => on ? [String(i + 1)] : [])
    }
    return {
      state,
      items: tracks.map((name) => ({ value: name, label: name })),
      actions: {
        pattern: (args: readonly string[]) => {
          const row = tracks.indexOf(args[0])
          const indexes = args.slice(1).map((arg) => parseInteger(arg, 1, steps))
          if (row < 0 || indexes.includes(-1)) return "Expected a track followed by step numbers (1–16)."
          grid[row] = grid[row].map((_, i) => indexes.includes(i + 1))
          lastEdit = `MCP / ${args[0]} → ${indexes.join(", ") || "cleared"}`
          frame.redraw()
          return ""
        },
        tempo: (args: readonly string[]) => {
          const value = parseInteger(args[0] ?? "", 40, 240)
          if (args.length !== 1 || value < 0) return "Expected a tempo from 40 to 240 BPM."
          bpm = value
          lastEdit = `MCP / tempo → ${bpm} BPM`
          frame.redraw()
          return ""
        },
        swing: (args: readonly string[]) => {
          const value = parseInteger(args[0] ?? "", 50, 75)
          if (args.length !== 1 || value < 0) return "Expected a swing percentage from 50 to 75."
          swing = value
          lastEdit = `MCP / swing → ${swing}%`
          frame.redraw()
          return ""
        },
        transport: (args: readonly string[]) => {
          if (args.length !== 1 || (args[0] !== "play" && args[0] !== "pause")) return "Expected play or pause."
          play(args[0] === "play")
          lastEdit = `MCP / transport → ${args[0]}`
          frame.redraw()
          return ""
        },
      },
    }
  }

  const session = { describe }
  return { view, keys, play, stop: synth.stop }
}

interface SequencerProps extends RootProps {
  session: {
    describe: (frame: Frame) => {
      state: Record<string, string | number | boolean | string[]>
      items: { value: string; label: string }[]
      actions: Record<string, (args: readonly string[]) => string>
    }
  }
}

const Sequencer = definePrimitive<null, null, SequencerProps, {
  Root: RootFunction<null, null, SequencerProps>
}>({
  name: "step-sequencer",
  state: () => null,
  api: () => null,
  agent: (root) => root.props.session.describe(root.frame),
  slots: (_slot, Root) => ({ Root }),
})
