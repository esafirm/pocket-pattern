import { basename } from "node:path"
import { center, definePrimitive, Dialog, drawBox, Input, Listbox, paint, setCell, text, type Color, type Frame, type Key, type RootFunction, type RootProps } from "tui"
import type { AgentStep } from "tui/agent"
import { editBeat, previewPrompt } from "./edits.ts"
import { createSynth, SAMPLE_RATE } from "./synth.ts"
import { exportWav, renderWav } from "./wav.ts"

import { browsePatterns, emptyGrid, readPattern, savePattern, soundNames, stepDuration, steps, tracks, type Pattern, type SavedPattern } from "./pattern.ts"
const colors = ["#FF887F", "#FFC873", "#70DFC9", "#BAAAFF"] as const
const ink = "#F6F0FC"
const mutedInk = "#B4ADC7"
const rule = "#57516F"
const panel: Color = "#161423"
const scopeColor = "#BDAAFF"
const agentColor = "#70DFC9"
const left = 1
const padStart = 10
const voiceStart = 10
const voiceStride = 8
const voiceKeys = ["1", "2", "3", "4"]
const minColumns = 44
const minRows = 16
const presets = [
  { name: "Night drive", bpm: 124, swing: 54, rows: [[1, 5, 9, 13], [5, 13], [3, 7, 11, 15], [1, 7, 10, 15]] },
  { name: "Broken signal", bpm: 108, swing: 58, rows: [[1, 4, 11], [5, 13, 16], [1, 3, 7, 9, 12, 15], [1, 6, 10, 14]] },
  { name: "Empty tape", bpm: 120, swing: 50, rows: [[], [], [], []] },
]
const commands = [
  "pattern [track, ...steps]: replace a track using step numbers 1–16. Pass only the track to clear it.",
  "accent [track, ...steps]: set accented hits, enabling the listed pads.",
  "tempo [bpm]: set 40–240 BPM.",
  "swing [percent]: set 50–75% swing.",
  "transport [play | pause]: start or pause playback.",
]

function panelLayout(frame: Frame) {
  const { columns, rows } = frame.rect
  const right = Math.min(98, columns - 2)
  const expanded = rows >= 22
  const scopeTop = expanded ? 3 : 1
  const scopeRows = Math.min(13, rows - (expanded ? 19 : 15))
  const gridTop = scopeTop + scopeRows + 2
  const groupGap = right >= 47 ? 1 : 0
  const padWidth = Math.max(2, Math.min(5, Math.floor((right - padStart - 3 * groupGap) / steps)))
  return { right, expanded, scopeTop, scopeRows, gridTop, voiceRow: gridTop + 1, trackTop: gridTop + 3, agentTop: gridTop + 8, padWidth, groupGap }
}

function section(frame: Frame, right: number, top: number, height: number, label: string, color: Color) {
  const rect = { x: left, y: top, columns: right - left + 1, rows: height + 1 }
  paint(frame, rect, { bg: panel })
  drawBox(frame.cells, rect, {
    border: "single",
    style: frame.styles.style({ fg: color, bg: panel }),
    title: label,
    titleStyle: frame.styles.style({ fg: color === rule ? ink : color, bg: panel, bold: true }),
  })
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
  const compactLevels = "·▁▂▃▄▅▆▇█"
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
    const level = Math.max(-1, Math.min(1, amplitude * 1.5))
    const traceStyle = Math.abs(index - scan) <= 3 ? liveTrace : trace
    if (rows === 1) {
      const bucket = Math.round(Math.abs(level) * (compactLevels.length - 1))
      setCell(frame.cells, x, top, compactLevels.charCodeAt(bucket), bucket === 0 ? grid : traceStyle)
      continue
    }
    const y = Math.round(middle - level * middle)
    for (let row = 0; row < rows; row++) {
      const axis = row === axisRow
      if (playing && Math.abs(amplitude) > 0.018 && row === y) setCell(frame.cells, x, top + row, traceGlyph, traceStyle)
      else if (playing && Math.abs(amplitude) > 0.04 && Math.abs(row - y) === 1) setCell(frame.cells, x, top + row, glowGlyph, glow)
      else if (playing && row > Math.min(previous, y) && row < Math.max(previous, y)) setCell(frame.cells, x, top + row, fillGlyph, fill)
      else if (axis || index % 8 === 0) setCell(frame.cells, x, top + row, gridGlyph, grid)
    }
    previous = y
  }
}

export function createSequencer(sound = false, realtime = false, onStep?: (latenessMs: number) => void, library = process.env.POCKET_PATTERN_LIBRARY || ".") {
  const synth = createSynth()
  let grid: boolean[][] = []
  let accents = emptyGrid()
  const muted = [false, false, false, false]
  const sounds = [0, 0, 0, 0]
  let pickingSound = false
  let bpm = 124
  let swing = 54
  let preset = 0
  let patternName = ""
  let inputDialog = ""
  let inputValue = ""
  let inputError = ""
  let proposal: ReturnType<typeof previewPrompt> | null = null
  let proposalBaseline = ""
  let proposalFromMcp = false
  const queue: SavedPattern[] = []
  let browser: { items: SavedPattern[]; message: string; selected: SavedPattern | null } | null = null
  const undo: Pattern[] = []
  const redo: Pattern[] = []
  let track = 0
  let column = 0
  let playing = false
  let playhead = -1
  let due = -1
  let timer: ReturnType<typeof setTimeout> | null = null
  let sampleRemainder = 0
  let scope = new Float32Array(64)
  let scopeStart = 0
  let stepMs = 120
  let lastEdit = ""
  let soundEnabled = sound

  function load(index: number) {
    preset = index
    const selected = presets[index]
    patternName = selected.name
    bpm = selected.bpm
    swing = selected.swing
    grid = selected.rows.map((row) => Array.from({ length: steps }, (_, i) => row.includes(i + 1)))
    accents = emptyGrid()
    muted.fill(false)
    sounds.fill(0)
  }
  load(0)

  function currentPattern(): Pattern {
    return { name: patternName, bpm, swing, grid: grid.map((row) => row.slice()), accents: accents.map((row) => row.slice()), muted: muted.slice(), sounds: sounds.slice() }
  }

  function restorePattern(pattern: Pattern) {
    patternName = pattern.name
    preset = presets.findIndex((entry) => entry.name === patternName)
    bpm = pattern.bpm
    swing = pattern.swing
    grid = pattern.grid.map((row) => row.slice())
    accents = pattern.accents.map((row) => row.slice())
    for (let row = 0; row < tracks.length; row++) {
      muted[row] = pattern.muted[row]
      sounds[row] = pattern.sounds[row]
    }
  }

  function editPattern(change: () => void) {
    const before = currentPattern()
    change()
    if (JSON.stringify(before) === JSON.stringify(currentPattern())) return
    undo.push(before)
    if (undo.length > 64) undo.shift()
    redo.length = 0
  }

  function togglePad() {
    editPattern(() => {
      grid[track][column] = !grid[track][column]
      if (!grid[track][column]) accents[track][column] = false
    })
  }

  function moveHistory(from: Pattern[], to: Pattern[], label: string) {
    const entry = from.pop()
    if (!entry) {
      lastEdit = "Nothing to " + label.toLowerCase()
      return
    }
    to.push(currentPattern())
    restorePattern(entry)
    lastEdit = label + " applied"
  }

  function openInputDialog(title: string) {
    inputDialog = title
    inputValue = ""
    inputError = ""
  }

  function submitInput(value: string) {
    const path = value.trim()
    if (!path) {
      inputError = inputDialog === "Prompt" ? "Enter a pattern edit." : "Enter a file path."
      return
    }
    try {
      if (inputDialog === "Prompt") {
        const draft = currentPattern()
        const baseline = JSON.stringify(draft)
        proposal = previewPrompt(path, draft)
        proposalFromMcp = false
        proposalBaseline = baseline
        inputDialog = ""
        return
      }
      if (inputDialog === "Export WAV") {
        exportWav(path, currentPattern())
        lastEdit = "Exported " + basename(path)
        inputDialog = ""
        return
      }
      if (inputDialog === "Queue pattern") {
        enqueue({ label: basename(path), pattern: readPattern(path) })
        inputDialog = ""
        return
      }
      if (inputDialog === "Save pattern") savePattern(path, currentPattern())
      else {
        const pattern = readPattern(path)
        editPattern(() => restorePattern(pattern))
      }
      lastEdit = (inputDialog === "Save pattern" ? "Saved " : "Loaded ") + path
      inputDialog = ""
    } catch (error) {
      inputError = error instanceof Error ? error.message : String(error)
    }
  }

  function enqueue(item: SavedPattern) {
    if (queue.length >= 16) throw new Error("The queue holds up to 16 patterns.")
    queue.push(item)
    lastEdit = "Queued " + item.label
  }

  function openBrowser(frame: Frame) {
    const state = { items: [] as SavedPattern[], message: "Reading patterns…", selected: null as SavedPattern | null }
    browser = state
    browsePatterns(library).then((items) => {
      state.items = items
      state.message = items.length ? "Enter opens actions  Esc closes" : "No saved patterns. Save one with S."
      frame.redraw()
    }, () => {
      state.message = "Could not read the pattern folder."
      frame.redraw()
    })
  }

  function browserAction(item: SavedPattern, action: string) {
    const state = browser
    if (!state) return
    if (action === "audition") {
      if (soundEnabled) synth.auditionPcm(renderWav(item.pattern).subarray(44))
      state.message = soundEnabled ? "Auditioning one bar" : "Audio is off. Use A to enable it."
      return
    }
    try {
      if (action === "queue") enqueue(item)
      else {
        editPattern(() => restorePattern(item.pattern))
        lastEdit = "Loaded " + item.label
      }
      synth.stopAudition()
      browser = null
    } catch (error) {
      state.message = error instanceof Error ? error.message : String(error)
    }
  }

  function proposeAgentEdits(edits: readonly AgentStep[]) {
    try {
      if (proposal || inputDialog || pickingSound || browser) throw new Error("Finish the open edit first.")
      if (edits.length === 0 || edits.length > 16) throw new Error("Expected 1–16 edits.")
      const pattern = currentPattern()
      const baseline = JSON.stringify(pattern)
      const changes: string[] = []
      let transport = ""
      for (const edit of edits) {
        if (edit.ref !== "sequencer" && edit.ref !== "Pocket Pattern") throw new Error("Expected the sequencer ref.")
        if (edit.args.length > steps + 1) throw new Error("Too many arguments for an edit.")
        if (edit.action === "transport") {
          if (edit.args.length !== 1 || (edit.args[0] !== "play" && edit.args[0] !== "pause")) {
            throw new Error("Expected play or pause.")
          }
          transport = edit.args[0]
        } else {
          changes.push(editBeat(pattern, edit.action, edit.args))
        }
      }
      if (transport) changes.push("Transport → " + transport)
      proposal = { pattern, changes, transport }
      proposalBaseline = baseline
      proposalFromMcp = true
      return { ok: true, error: "", pending: true, preview: changes }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error), pending: false, preview: [] as string[] }
    }
  }

  function finishProposal(apply: boolean) {
    const pending = proposal
    proposal = null
    if (!pending) return
    const source = proposalFromMcp ? "MCP" : "Prompt"
    if (!apply) {
      lastEdit = source + " canceled"
      return
    }
    if (JSON.stringify(currentPattern()) !== proposalBaseline) {
      lastEdit = "Pattern changed. Preview the edit again."
      return
    }
    editPattern(() => restorePattern(pending.pattern))
    if (pending.transport) play(pending.transport === "play")
    lastEdit = source + " applied"
  }

  function stop() {
    if (timer !== null) clearTimeout(timer)
    timer = null
    playing = false
    playhead = -1
    synth.stop()
  }

  function play(value: boolean) {
    if (playing === value) return
    if (!value) {
      stop()
      return
    }
    playing = true
    playhead = -1
    due = -1
    sampleRemainder = 0
    if (soundEnabled) synth.start()
    if (realtime) tick()
  }

  function tick() {
    advance(performance.now())
    const wait = synth.ready() ? Math.max(1, Math.ceil(due - performance.now())) : 4
    timer = setTimeout(tick, wait)
  }

  function advance(now: number) {
    if (!playing || now < due || !synth.ready()) return
    const lateness = due >= 0 ? now - due : 0
    if (due < 0 || lateness >= stepMs) due = now
    if (playhead === steps - 1) {
      const next = queue.shift()
      if (next) {
        editPattern(() => restorePattern(next.pattern))
        lastEdit = "Playing " + next.label
      }
    }
    playhead = (playhead + 1) % steps
    scopeStart = due
    stepMs = stepDuration(bpm, swing, playhead)
    const exactFrames = stepMs * SAMPLE_RATE / 1000 + sampleRemainder
    const frames = Math.round(exactFrames)
    sampleRemainder = exactFrames - frames
    scope = synth.mix(grid.map((row) => row[playhead]), muted, frames, sounds, accents.map((row) => row[playhead]))
    due += stepMs
    onStep?.(lateness)
  }

  function view(frame: Frame) {
    Sequencer.Root(frame, { id: "sequencer", label: "Pocket Pattern", session }, () => {
      if (playing) frame.animate()
      const { columns, rows } = frame.rect
      const layout = panelLayout(frame)
      if (columns < minColumns || rows < minRows) {
        text(frame, 2, 0, "Pocket Pattern", { bold: true, fg: ink })
        text(frame, 2, 2, "Resize to at least 44 × 16.", { fg: mutedInk })
        return
      }

      const { right, scopeTop, scopeRows, gridTop, voiceRow, trackTop, agentTop, expanded, padWidth, groupGap } = layout
      const drawRight = (y: number, value: string, fg: Color, bg: Color = "default") => {
        text(frame, right - value.length - 1, y, value, { fg, bg })
      }
      const playLabel = playing ? "▶ Playing" : "■ Paused"
      const header = expanded ? 1 : 0
      text(frame, 2, header, "Pocket Pattern", { bold: true, fg: ink })
      const showBpm = proposal?.pattern.bpm ?? bpm
      const showSwing = proposal?.pattern.swing ?? swing
      drawRight(header, `${showBpm} BPM / ${showSwing}% swing`, showBpm !== bpm || showSwing !== swing ? agentColor : ink)

      section(frame, right, scopeTop, scopeRows + 1, "Signal / 48 kHz", scopeColor)
      const status = playhead < 0 ? playLabel : `▶ Step ${String(playhead + 1).padStart(2, "0")} / 16`
      drawRight(scopeTop, " " + status + " ", scopeColor, panel)
      const progress = playing ? Math.min(1, ((realtime ? performance.now() : frame.time) - scopeStart) / stepMs) : -1
      drawScope(frame, right, scopeTop + 1, scopeRows, scope, progress)

      const queueLabel = queue.length ? " / " + queue.length + " queued" : ""
      section(frame, right, gridTop, 7, "16 steps" + queueLabel + " / " + patternName, rule)
      text(frame, 3, voiceRow, "Voice", { fg: mutedInk, bg: panel })
      for (let row = 0; row < tracks.length; row++) {
        const selected = row === track
        const tint = colors[row]
        const voice = (voiceKeys[row] + " " + tracks[row]).padEnd(voiceStride - 1)
        text(frame, voiceStart + row * voiceStride, voiceRow, voice, {
          fg: selected ? "#171425" : tint, bg: selected ? tint : "#282439", bold: selected,
        })
      }
      for (let i = 0; i < steps; i++) {
        const x = padStart + i * padWidth + Math.floor(i / 4) * groupGap
        if (i === playhead) text(frame, x, trackTop - 1, "▼", { fg: ink, bold: true })
        else if (i % 4 === 0) text(frame, x, trackTop - 1, String(i + 1), { fg: mutedInk })
      }
      for (let row = 0; row < tracks.length; row++) {
        const y = trackTop + row
        const tint = colors[row]
        text(frame, 3, y, (muted[row] ? "×" : row === track ? "›" : " ") + " " + tracks[row], {
          fg: muted[row] ? mutedInk : tint, bold: row === track,
        })
        for (let i = 0; i < steps; i++) {
          const x = padStart + i * padWidth + Math.floor(i / 4) * groupGap
          if (proposal) {
            const next = proposal.pattern.grid[row][i]
            const changed = next !== grid[row][i] || proposal.pattern.accents[row][i] !== accents[row][i]
            if (changed) {
              const mark = next !== grid[row][i] ? (next ? "+" : "−") : "✦"
              const tint = next ? "#70DFC9" : "#FF887F"
              text(frame, x, y, mark.padEnd(padWidth - 1), { fg: "#171425", bg: tint, bold: true })
              continue
            }
          }
          const active = grid[row][i] && !muted[row]
          const selected = row === track && i === column
          const current = i === playhead
          const bg = active ? (current ? ink : tint) : current ? "#46405E" : i % 4 === 0 ? "#322D45" : "#242135"
          const glyph = accents[row][i] ? (selected ? "✦" : "+") : selected ? "◆" : grid[row][i] && muted[row] ? "×" : " "
          text(frame, x, y, glyph.padEnd(padWidth - 1), {
            fg: active ? "#171425" : selected ? ink : mutedInk, bg,
          })
        }
      }

      const agentTitle = proposal ? (proposalFromMcp ? "MCP preview" : "Preview prompt") : "Agent / MCP"
      section(frame, right, agentTop, expanded ? 3 : 2, agentTitle, agentColor)
      const clip = { x: 3, y: agentTop + 1, columns: right - 4, rows: 2 }
      const prompt = expanded
        ? '/ prompt: "Add a hat on step 16"  •  MCP available'
        : '/ prompt: "Add a hat on step 16"'
      const ready = "Enter apply  Esc cancel"
      if (proposal) {
        const summary = proposalSummary(proposal.pattern, proposal.transport)
        text(frame, 3, agentTop + 1, expanded ? summary : ready + (proposal.transport ? "  /  " + proposal.transport : ""), { fg: ink }, clip)
        if (expanded) text(frame, 3, agentTop + 2, ready + "  + add  − remove  ✦ accent", { fg: agentColor }, clip)
      } else {
        text(frame, 3, agentTop + 1, !expanded && lastEdit ? lastEdit : "› " + prompt, { fg: ink }, clip)
        if (expanded) {
          text(frame, 3, agentTop + 2, lastEdit || "Waiting for an MCP edit", { fg: lastEdit ? agentColor : mutedInk }, clip)
        }
      }

      const footer = agentTop + (expanded ? 4 : 3)
      const soundState = !playing && soundEnabled ? "Sound armed" : synth.status()
      text(frame, 2, footer, "Space play  Enter pad  X accent  Q quit", { fg: mutedInk })
      if (right >= 39 + soundState.length) drawRight(footer, soundState, mutedInk)
      if (expanded) text(frame, 2, footer + 1, "B browse  S save  U/R undo/redo  I sounds  W WAV", { fg: mutedInk })
      if (browser) {
        const state = browser
        const selected = state.selected
        const rect = center(frame.rect, Math.min(64, columns - 4), Math.min(12, Math.max(6, state.items.length + 4)))
        const title = selected ? selected.label : "Saved patterns"
        Dialog.Root(frame, {
          id: selected ? "pattern-actions" : "pattern-browser", open: true, title, agent: "hidden",
          onOpenChange: (open) => {
            if (open) return
            synth.stopAudition()
            if (state.selected) {
              state.selected = null
              state.message = "Enter opens actions  Esc closes"
            } else browser = null
          },
        }, (root) => Dialog.Content(root, rect, () => {
          const listRect = { x: rect.x + 2, y: rect.y + 1, columns: rect.columns - 4, rows: rect.rows - 3 }
          if (selected) {
            Listbox.Root(frame, {
              id: "pattern-action-list", agent: "hidden", value: "",
              items: [
                { value: "audition", label: "Audition one bar" },
                { value: "load", label: "Load now" },
                { value: "queue", label: "Queue for next bar" },
              ],
              onValueChange: (action) => browserAction(selected, action),
            }, (list) => Listbox.Content(list, listRect))
          } else if (state.items.length) {
            Listbox.Root(frame, {
              id: "saved-pattern-list", agent: "hidden",
              items: state.items.map((entry, index) => ({ value: String(index), label: entry.label + "  " + entry.pattern.bpm + " BPM" })),
              onValueChange: (value) => {
                state.selected = state.items[Number(value)]
                state.message = "Enter chooses  Esc goes back"
              },
            }, (list) => Listbox.Content(list, listRect))
          }
          const line = { ...listRect, y: rect.y + rect.rows - 2, rows: 1 }
          text(frame, line.x, line.y, state.message, { fg: mutedInk }, line)
        }))
      }
      if (pickingSound) {
        const rect = center(frame.rect, Math.min(44, columns - 4), 6)
        Dialog.Root(frame, {
          id: "sounds", open: true, title: "Sound / " + tracks[track], agent: "hidden",
          onOpenChange: (open) => { if (!open) pickingSound = false },
        }, (root) => Dialog.Content(root, rect, () => {
          Listbox.Root(frame, {
            id: "sound-list", agent: "hidden",
            items: soundNames[track].map((label, index) => ({ label, value: String(index) })),
            defaultHighlighted: String(sounds[track]),
            onHighlight: (value) => { if (soundEnabled) synth.audition(track, Number(value)) },
            onValueChange: (value) => {
              editPattern(() => { sounds[track] = Number(value) })
              lastEdit = tracks[track] + " / " + soundNames[track][sounds[track]]
              pickingSound = false
            },
          }, (list) => Listbox.Content(list, { x: rect.x + 2, y: rect.y + 1, columns: rect.columns - 4, rows: 2 }))
          text(frame, rect.x + 2, rect.y + 4, "↑↓ audition  Enter apply  Esc cancel", { fg: mutedInk })
        }))
      }
      if (inputDialog) {
        const rect = center(frame.rect, Math.min(64, columns - 4), 6)
        Dialog.Root(frame, {
          id: "edit-input", open: true, title: inputDialog, agent: "hidden",
          onOpenChange: (open) => { if (!open) inputDialog = "" },
        }, (root) => Dialog.Content(root, rect, () => {
          Input.Root(frame, {
            id: "edit-input-field", value: inputValue, placeholder: inputDialog === "Prompt" ? "Add a hat on step 16" : inputDialog === "Export WAV" ? "loop.wav" : "pattern.json", agent: "hidden",
            onValueChange: (value) => { inputValue = value; inputError = "" },
            onSubmit: submitInput,
          }, (input) => Input.Field(input, { x: rect.x + 2, y: rect.y + 2, columns: rect.columns - 4, rows: 1 }))
          text(frame, rect.x + 2, rect.y + 4, inputError || "Enter confirm  Esc cancel", { fg: mutedInk }, {
            x: rect.x + 2, y: rect.y + 4, columns: rect.columns - 4, rows: 1,
          })
        }))
      }
    })
  }

  function proposalSummary(pattern: Pattern, transport: string) {
    let pads = 0
    for (let row = 0; row < tracks.length; row++) {
      for (let i = 0; i < steps; i++) {
        if (grid[row][i] !== pattern.grid[row][i] || accents[row][i] !== pattern.accents[row][i]) pads++
      }
    }
    const summary: string[] = []
    if (pads) summary.push(pads + (pads === 1 ? " pad" : " pads"))
    if (pattern.bpm !== bpm) summary.push(pattern.bpm + " BPM")
    if (pattern.swing !== swing) summary.push(pattern.swing + "% swing")
    if (transport) summary.push(transport)
    return summary.join("  /  ") || "No pattern changes"
  }

  function keys(key: Key, frame: Frame) {
    if (key.ctrl || key.alt) return false
    if (proposal) {
      if (key.name === "enter") finishProposal(true)
      else if (key.name === "escape") finishProposal(false)
      return true
    }
    if (key.name === "left") column = (column + steps - 1) % steps
    else if (key.name === "right") column = (column + 1) % steps
    else if (key.name === "up") track = (track + tracks.length - 1) % tracks.length
    else if (key.name === "down") track = (track + 1) % tracks.length
    else if (key.name === "enter") togglePad()
    else if (key.name === "mouse" && key.mouse?.action === "press" && key.mouse.button === "left") {
      if (frame.rect.rows < minRows || frame.rect.columns < minColumns) return false
      const { voiceRow, trackTop, padWidth, groupGap } = panelLayout(frame)
      if (key.mouse.y === voiceRow) {
        const offset = key.mouse.x - voiceStart
        const voice = Math.floor(offset / voiceStride)
        if (voice < 0 || voice >= tracks.length || offset % voiceStride === voiceStride - 1) return false
        track = voice
        return true
      }
      const row = key.mouse.y - trackTop
      if (row < 0 || row >= tracks.length) return false
      const offset = key.mouse.x - padStart
      if (offset < 0) {
        if (key.mouse.x < 3 || key.mouse.x > 8) return false
        editPattern(() => { muted[row] = !muted[row] })
      } else {
        const groupWidth = 4 * padWidth + groupGap
        const within = offset % groupWidth
        const clicked = Math.floor(offset / groupWidth) * 4 + Math.floor(within / padWidth)
        if (within >= 4 * padWidth || clicked >= steps) return false
        track = row
        column = clicked
        togglePad()
      }
    } else if (key.name !== "char") return false
    else if (voiceKeys.includes(key.text)) {
      track = voiceKeys.indexOf(key.text)
      return true
    } else if (key.base === "space") play(!playing)
    else if (key.base === "m") editPattern(() => { muted[track] = !muted[track] })
    else if (key.base === "u") {
      moveHistory(undo, redo, "Undo")
      return true
    } else if (key.base === "r") {
      moveHistory(redo, undo, "Redo")
      return true
    }
    else if (key.base === "x") editPattern(() => {
      accents[track][column] = !accents[track][column]
      grid[track][column] = true
    })
    else if (key.base === "b") openBrowser(frame)
    else if (key.text === "/") openInputDialog("Prompt")
    else if (key.base === "i") {
      pickingSound = true
      if (soundEnabled) synth.audition(track, sounds[track])
    } else if (key.base === "w") openInputDialog("Export WAV")
    else if (key.base === "s") openInputDialog("Save pattern")
    else if (key.base === "l") openInputDialog("Load pattern")
    else if (key.base === "c") {
      if (key.shift || key.text === "C") {
        queue.length = 0
        lastEdit = "Queue cleared"
        return true
      }
      openInputDialog("Queue pattern")
    }
    else if (key.base === "p") editPattern(() => load((preset + 1) % presets.length))
    else if (key.text === "+" || key.text === "=") editPattern(() => { bpm = Math.min(240, bpm + 1) })
    else if (key.text === "-") editPattern(() => { bpm = Math.max(40, bpm - 1) })
    else if (key.text === "[") editPattern(() => { swing = Math.max(50, swing - 1) })
    else if (key.text === "]") editPattern(() => { swing = Math.min(75, swing + 1) })
    else if (key.base === "a") {
      soundEnabled = !soundEnabled
      if (playing && soundEnabled) synth.start()
      else synth.stop()
    } else return false
    lastEdit = ""
    return true
  }

  function describe() {
    const state: Record<string, string | number | boolean | string[]> = {
      bpm, swing, playing, step: playhead + 1, preset: patternName,
      muted: tracks.filter((_, row) => muted[row]),
      selectedVoice: tracks[track],
      previewPending: proposal !== null,
      approval: "MCP edits are previews. The terminal user applies them with Enter or cancels with Esc.",
      queuedPatterns: queue.map((item) => item.label),
      sounds: sounds.map((sound, row) => soundNames[row][sound]),
      commands,
    }
    for (let row = 0; row < tracks.length; row++) {
      state[tracks[row] + "Accents"] = accents[row].flatMap((on, i) => on ? [String(i + 1)] : [])
      state[tracks[row]] = grid[row].flatMap((on, i) => on ? [String(i + 1)] : [])
    }
    function propose(action: string, args: readonly string[]) {
      return proposeAgentEdits([{ ref: "sequencer", action, args }]).error
    }
    return {
      state,
      items: tracks.map((name) => ({ value: name, label: name })),
      actions: {
        pattern: (args: readonly string[]) => propose("pattern", args),
        accent: (args: readonly string[]) => propose("accent", args),
        tempo: (args: readonly string[]) => propose("tempo", args),
        swing: (args: readonly string[]) => propose("swing", args),
        transport: (args: readonly string[]) => propose("transport", args),
      },
    }
  }

  const session = { describe }
  return { view, keys, play, stop, advance, proposeAgentEdits }
}

interface SequencerProps extends RootProps {
  session: {
    describe: () => {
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
  agent: (root) => root.props.session.describe(),
  slots: (_slot, Root) => ({ Root }),
})
