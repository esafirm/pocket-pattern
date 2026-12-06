import { definePrimitive, paint, setCell, text, type Color, type Frame, type Key, type RootFunction, type RootProps } from "tui"
import { createSynth } from "./synth.ts"

const tracks = ["kick", "clap", "hat", "bass"]
const colors = ["#FF887F", "#FFC873", "#70DFC9", "#BAAAFF"] as const
const ink = "#F6F0FC"
const mutedInk = "#B4ADC7"
const rule = "#57516F"
const panel: Color = "#161423"
const scopeColor = "#BDAAFF"
const agentColor = "#70DFC9"
const left = 1
const padStart = 10
const minColumns = 44
const minRows = 16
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

function panelLayout(frame: Frame) {
  const { columns, rows } = frame.rect
  const right = Math.min(98, columns - 2)
  const expanded = rows >= 22
  const scopeTop = expanded ? 3 : 1
  const scopeRows = Math.min(13, rows - (expanded ? 18 : 14))
  const gridTop = scopeTop + scopeRows + 2
  const groupGap = right >= 47 ? 1 : 0
  const padWidth = Math.max(2, Math.min(5, Math.floor((right - padStart - 3 * groupGap) / steps)))
  return { right, expanded, scopeTop, scopeRows, gridTop, trackTop: gridTop + 2, agentTop: gridTop + 7, padWidth, groupGap }
}

function section(frame: Frame, right: number, top: number, height: number, label: string, color: Color) {
  paint(frame, { x: left, y: top, columns: right - left + 1, rows: height + 1 }, { bg: panel })
  const line = "─".repeat(right - left - 1)
  const edge = frame.styles.style({ fg: color, bg: panel })
  text(frame, left, top, "╭" + line + "╮", edge)
  text(frame, left, top + height, "╰" + line + "╯", edge)
  text(frame, left + 2, top, " " + label + " ", { fg: color === rule ? ink : color, bg: panel, bold: true })
  for (let y = top + 1; y < top + height; y++) {
    text(frame, left, y, "│", edge)
    text(frame, right, y, "│", edge)
  }
}

function drawScope(frame: Frame, right: number, top: number, rows: number, samples: Float32Array, progress: number) {
  const width = right - left - 1
  const middle = (rows - 1) / 2
  const playing = progress >= 0
  const scan = Math.floor(progress * (width - 1))
  const grid = frame.styles.style({ fg: "#39314F", bg: panel })
  const fill = frame.styles.style({ fg: "#63528E", bg: "#201A36" })
  const glow = frame.styles.style({ fg: "#AA8AF7", bg: "#39285A" })
  const trace = frame.styles.style({ fg: "#D8BBFF", bg: "#67499E" })
  const liveTrace = frame.styles.style({ fg: "#FFF4FF", bg: "#A283E6" })
  const axisRow = Math.round(middle)
  const traceGlyph = "▀".charCodeAt(0)
  const glowGlyph = "▒".charCodeAt(0)
  const fillGlyph = "░".charCodeAt(0)
  const gridGlyph = "·".charCodeAt(0)
  let previous = axisRow
  for (let index = 0; index < width; index++) {
    const x = left + 1 + index
    const position = index * (samples.length - 1) / (width - 1)
    const sample = Math.floor(position)
    const fraction = position - sample
    const amplitude = playing ? samples[sample] * (1 - fraction) + samples[Math.min(sample + 1, samples.length - 1)] * fraction : 0
    const y = Math.round(middle - Math.max(-1, Math.min(1, amplitude * 1.5)) * middle)
    for (let row = 0; row < rows; row++) {
      const axis = row === axisRow
      if (playing && Math.abs(amplitude) > 0.018 && row === y) setCell(frame.cells, x, top + row, traceGlyph, Math.abs(index - scan) <= 3 ? liveTrace : trace)
      else if (playing && Math.abs(amplitude) > 0.04 && Math.abs(row - y) === 1) setCell(frame.cells, x, top + row, glowGlyph, glow)
      else if (playing && row > Math.min(previous, y) && row < Math.max(previous, y)) setCell(frame.cells, x, top + row, fillGlyph, fill)
      else if (axis || index % 8 === 0) setCell(frame.cells, x, top + row, gridGlyph, grid)
    }
    previous = y
  }
}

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
  let scopeStart = 0
  let stepMs = 120
  let lastEdit = ""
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
    scopeStart = due
    stepMs = 30000 / bpm * share / 100
    scope = synth.mix(grid.map((row) => row[playhead]), muted, stepMs)
    due += stepMs
  }

  function view(frame: Frame) {
    Sequencer.Root(frame, { id: "sequencer", label: "Pocket Pattern", session }, () => {
      advance(frame.time)
      if (playing) frame.animate()
      const { columns, rows } = frame.rect
      const layout = panelLayout(frame)
      if (columns < minColumns || rows < minRows) {
        text(frame, 2, 0, "Pocket Pattern", { bold: true, fg: ink })
        text(frame, 2, 2, "Resize to at least 44 × 16.", { fg: mutedInk })
        return
      }

      const { right, scopeTop, scopeRows, gridTop, trackTop, agentTop, expanded, padWidth, groupGap } = layout
      const drawRight = (y: number, value: string, fg: Color) => {
        text(frame, right - value.length - 1, y, value, { fg })
      }
      const playLabel = playing ? "▶ Playing" : "■ Paused"
      const header = expanded ? 1 : 0
      text(frame, 2, header, "Pocket Pattern", { bold: true, fg: ink })
      drawRight(header, `${bpm} BPM / ${swing}% swing`, ink)

      section(frame, right, scopeTop, scopeRows + 1, "Signal / 48 kHz", scopeColor)
      const status = playhead < 0 ? playLabel : `▶ Step ${String(playhead + 1).padStart(2, "0")} / 16`
      drawRight(scopeTop, " " + status + " ", scopeColor)
      const progress = playing ? Math.min(1, (frame.time - scopeStart) / stepMs) : -1
      drawScope(frame, right, scopeTop + 1, scopeRows, scope, progress)

      section(frame, right, gridTop, 6, "16 steps / " + presets[preset].name, rule)
      for (let i = 0; i < steps; i++) {
        const x = padStart + i * padWidth + Math.floor(i / 4) * groupGap
        if (i === playhead) text(frame, x, gridTop + 1, "▼", { fg: ink, bold: true })
        else if (i % 4 === 0) text(frame, x, gridTop + 1, String(i + 1), { fg: mutedInk })
      }
      for (let row = 0; row < tracks.length; row++) {
        const y = trackTop + row
        const tint = colors[row]
        text(frame, 3, y, (muted[row] ? "×" : row === track ? "›" : " ") + " " + tracks[row], {
          fg: muted[row] ? mutedInk : tint, bold: row === track,
        })
        for (let i = 0; i < steps; i++) {
          const x = padStart + i * padWidth + Math.floor(i / 4) * groupGap
          const active = grid[row][i] && !muted[row]
          const selected = row === track && i === column
          const current = i === playhead
          const bg = active ? (current ? ink : tint) : current ? "#46405E" : i % 4 === 0 ? "#322D45" : "#242135"
          const glyph = selected ? "◆" : grid[row][i] && muted[row] ? "×" : " "
          text(frame, x, y, glyph.padEnd(padWidth - 1), {
            fg: active ? "#171425" : selected ? ink : mutedInk, bg,
          })
        }
      }

      section(frame, right, agentTop, expanded ? 3 : 2, "Agent / MCP", agentColor)
      const clip = { x: 3, y: agentTop + 1, columns: right - 4, rows: 2 }
      const prompt = expanded
        ? 'Try in your MCP client: "Add a hat on step 16"'
        : 'Try: "Add a hat on step 16"'
      text(frame, 3, agentTop + 1, !expanded && lastEdit ? lastEdit : "› " + prompt, { fg: ink }, clip)
      if (expanded) {
        text(frame, 3, agentTop + 2, lastEdit || "Waiting for an MCP edit", { fg: lastEdit ? agentColor : mutedInk }, clip)
      }

      const footer = agentTop + (expanded ? 4 : 3)
      const soundState = !playing && soundEnabled ? "Sound armed" : synth.status()
      text(frame, 2, footer, "Space play  Enter pad  M mute  Q quit", { fg: mutedInk })
      if (right >= 39 + soundState.length) drawRight(footer, soundState, mutedInk)
      if (expanded) text(frame, 2, footer + 1, "←↑↓→ move  +/- tempo  [/] swing  P preset  A audio", { fg: mutedInk })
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
      const { trackTop, padWidth, groupGap } = panelLayout(frame)
      const row = key.mouse.y - trackTop
      if (frame.rect.rows < minRows || frame.rect.columns < minColumns || row < 0 || row >= tracks.length) return false
      const offset = key.mouse.x - padStart
      if (offset < 0) {
        if (key.mouse.x < 3 || key.mouse.x > 8) return false
        muted[row] = !muted[row]
      } else {
        const groupWidth = 4 * padWidth + groupGap
        const within = offset % groupWidth
        const clicked = Math.floor(offset / groupWidth) * 4 + Math.floor(within / padWidth)
        if (within >= 4 * padWidth || clicked >= steps) return false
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
