import assert from "node:assert/strict"
import test from "node:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { createTestApp, type Frame } from "tui"
import { createAgent } from "tui/agent"
import { createSequencer } from "./sequencer.ts"

function testSequencer() {
  const sequencer = createSequencer()
  return { ...sequencer, view: (frame: Frame) => {
    sequencer.advance(frame.time)
    sequencer.view(frame)
  } }
}

test("keyboard, mouse, and MCP edit the same live pattern", () => {
  const sequencer = testSequencer()
  const app = createTestApp({ ...sequencer, columns: 80, rows: 24, mouse: true })
  const agent = createAgent(app)
  const state = () => agent.snapshot().components[0].state
  function act(action: string, args: string[]) {
    const result = sequencer.proposeAgentEdits([{ ref: "sequencer", action, args }])
    if (result.pending) app.press("enter")
    return result
  }

  const initial = agent.snapshot().components[0]
  assert.deepEqual(initial.actions.slice().sort(), ["accent", "pattern", "swing", "tempo", "transport"])
  assert.match(initial.state.commands.join("\n"), /pattern \[track, \.\.\.steps\]/)
  assert.match(app.screen().join("\n"), /Add a hat on step 16/)
  assert.deepEqual(initial.state.kick, ["1", "5", "9", "13"])
  app.press("enter")
  assert.deepEqual(state().kick, ["5", "9", "13"])
  const kick = app.find("› kick")!
  app.click(10, kick.y)
  assert.deepEqual(state().kick, ["1", "5", "9", "13"])
  assert.equal(act("pattern", ["hat", "2", "6"]).ok, true)
  assert.deepEqual(state().hat, ["2", "6"])
  assert.match(app.screen().join("\n"), /MCP applied/)
  assert.equal(act("pattern", ["hat", "17"]).ok, false)
  assert.deepEqual(state().hat, ["2", "6"])
  assert.equal(act("tempo", ["132"]).ok, true)
  assert.equal(state().bpm, 132)
  assert.equal(act("swing", ["60"]).ok, true)
  assert.equal(state().swing, 60)
  assert.equal(act("transport", ["play"]).ok, true)
  app.advance(200)
  assert.ok(Number(state().step) >= 1)
  app.press("space")
  assert.equal(state().playing, false)
  app.resize(44, 16)
  const hat = app.find("  hat")!
  app.click(40, hat.y)
  assert.deepEqual(state().hat, ["2", "6", "16"])
  assert.match(app.screen().join("\n"), /Q quit/)
  app.resize(20, 10)
  assert.equal(state().bpm, 132)
})

test("voice buttons and shortcuts select a track without changing the pattern", () => {
  const app = createTestApp({ ...createSequencer(), columns: 44, rows: 16, mouse: true })
  const agent = createAgent(app)
  const state = () => agent.snapshot().components[0].state

  assert.equal(state().selectedVoice, "kick")
  const clap = app.find("2 clap")!
  app.click(clap.x, clap.y)
  assert.equal(state().selectedVoice, "clap")
  assert.deepEqual(state().clap, ["5", "13"])
  app.press("4")
  assert.equal(state().selectedVoice, "bass")
  app.press("enter")
  assert.deepEqual(state().bass, ["7", "10", "15"])
  assert.equal(app.cell(1, 1).text, "┌")
  assert.equal(app.cell(42, 1).text, "┐")
  assert.equal(app.cell(1, 14).text, "└")
  assert.equal(app.cell(42, 14).text, "┘")
})

test("saving and loading restores the pattern through the terminal dialog", () => {
  const path = join(mkdtempSync(join(tmpdir(), "pocket-pattern-")), "beat.json")
  const app = createTestApp({ ...createSequencer(), columns: 80, rows: 24, mouse: true })
  const agent = createAgent(app)
  app.press("s")
  app.type(path)
  app.press("enter")
  assert.match(app.screen().join("\n"), /Saved /)
  app.press("p")
  app.press("l")
  app.type(path)
  app.press("enter")
  assert.deepEqual(agent.snapshot().components[0].state.kick, ["1", "5", "9", "13"])
  assert.match(app.screen().join("\n"), /Loaded /)
  app.press("s")
  app.type(path)
  app.press("enter")
  assert.match(app.screen().join("\n"), /EEXIST/)
})

test("undo groups an MCP request and redo restores its applied edits", () => {
  const sequencer = testSequencer()
  const app = createTestApp({ ...sequencer, columns: 80, rows: 24 })
  const agent = createAgent(app)
  const state = () => agent.snapshot().components[0].state
  app.press("enter")
  const result = sequencer.proposeAgentEdits([
    { ref: "sequencer", action: "tempo", args: ["128"] },
    { ref: "sequencer", action: "pattern", args: ["hat", "16"] },
  ])
  assert.equal(result.ok, true)
  app.press("enter")
  assert.equal(sequencer.proposeAgentEdits([{ ref: "sequencer", action: "swing", args: ["60"] }]).ok, true)
  app.press("enter")
  app.press("u")
  assert.equal(state().swing, 54)
  assert.equal(state().bpm, 128)
  app.press("u")
  assert.equal(state().bpm, 124)
  assert.deepEqual(state().hat, ["3", "7", "11", "15"])
  assert.deepEqual(state().kick, ["5", "9", "13"])
  app.press("r")
  assert.equal(state().bpm, 128)
  assert.deepEqual(state().hat, ["16"])
  app.press("u")
  app.press("enter")
  app.press("r")
  assert.equal(state().bpm, 124)
})

test("a sound is chosen only after confirming the audition", () => {
  const app = createTestApp({ ...createSequencer(), columns: 80, rows: 24 })
  const agent = createAgent(app)
  const state = () => agent.snapshot().components[0].state
  app.press("3")
  app.press("i")
  app.press("down")
  assert.equal(state().sounds[2], "Closed hat")
  app.press("escape")
  assert.equal(state().sounds[2], "Closed hat")
  app.press("i")
  app.press("down")
  app.press("enter")
  assert.equal(state().sounds[2], "Open hat")
  app.press("u")
  assert.equal(state().sounds[2], "Closed hat")
})

test("terminal prompts preview shared edits before applying them", () => {
  const app = createTestApp({ ...createSequencer(), columns: 80, rows: 24 })
  const agent = createAgent(app)
  const state = () => agent.snapshot().components[0].state
  app.press("/")
  app.type("Add a hat on step 16; 128 BPM; 57% swing")
  app.press("enter")
  assert.match(app.screen().join("\n"), /Preview prompt/)
  assert.deepEqual(state().hat, ["3", "7", "11", "15"])
  assert.equal(state().bpm, 124)
  app.press("enter")
  assert.deepEqual(state().hat, ["3", "7", "11", "15", "16"])
  assert.equal(state().bpm, 128)
  assert.equal(state().swing, 57)
  app.press("u")
  assert.equal(state().bpm, 124)
  assert.deepEqual(state().hat, ["3", "7", "11", "15"])

  app.press("/")
  app.type("140 BPM; add a hat on step 17")
  app.press("enter")
  assert.equal(state().bpm, 124)
  assert.match(app.screen().join("\n"), /Expected a track/)
})

test("accents enable a pad and are removed when that pad is switched off", () => {
  const app = createTestApp({ ...createSequencer(), columns: 80, rows: 24 })
  const agent = createAgent(app)
  const state = () => agent.snapshot().components[0].state
  app.press("right")
  app.press("x")
  assert.deepEqual(state().kickAccents, ["2"])
  assert.ok(state().kick.includes("2"))
  app.press("enter")
  assert.deepEqual(state().kickAccents, [])
  assert.ok(!state().kick.includes("2"))
  const accent = agent.act({ steps: [{ ref: "sequencer", action: "accent", args: ["hat", "16"] }] })
  assert.equal(accent.ok, true)
  app.press("enter")
  assert.deepEqual(state().hatAccents, ["16"])
  assert.ok(state().hat.includes("16"))
})

test("queued patterns play for one bar each before the last one loops", () => {
  const dir = mkdtempSync(join(tmpdir(), "pocket-pattern-chain-"))
  const starter = join(dir, "starter.json")
  const fill = join(dir, "fill.json")
  const app = createTestApp({ ...testSequencer(), columns: 80, rows: 24 })
  const agent = createAgent(app)
  const state = () => agent.snapshot().components[0].state
  function enterPath(key: string, path: string) {
    app.press(key)
    app.type(path)
    app.press("enter")
  }
  enterPath("s", starter)
  app.press("p")
  enterPath("s", fill)
  app.press("p")
  enterPath("c", fill)
  enterPath("c", starter)
  assert.deepEqual(state().queuedPatterns, ["fill.json", "starter.json"])
  app.press("space")
  for (let i = 0; i < 60; i++) app.advance(16)
  assert.equal(state().preset, "Empty tape")
  for (let i = 0; i < 80; i++) app.advance(16)
  assert.equal(state().preset, "Broken signal")
  assert.deepEqual(state().queuedPatterns, ["starter.json"])
  for (let i = 0; i < 150; i++) app.advance(16)
  assert.equal(state().preset, "Night drive")
  assert.deepEqual(state().queuedPatterns, [])
})

test("WAV export renders one swung bar as 48 kHz mono PCM", () => {
  const path = join(mkdtempSync(join(tmpdir(), "pocket-pattern-wav-")), "loop.wav")
  const app = createTestApp({ ...createSequencer(), columns: 80, rows: 24 })
  app.press("w")
  app.type(path)
  app.press("enter")
  assert.match(app.screen().join("\n"), /Exported loop.wav/)
  const wav = readFileSync(path)
  assert.equal(wav.toString("ascii", 0, 4), "RIFF")
  assert.equal(wav.toString("ascii", 8, 12), "WAVE")
  assert.equal(wav.readUInt16LE(22), 1)
  assert.equal(wav.readUInt32LE(24), 48000)
  assert.equal(wav.readUInt16LE(34), 16)
  assert.equal(wav.readUInt32LE(40), Math.round(240 / 124 * 48000) * 2)
  assert.equal(wav.length, wav.readUInt32LE(40) + 44)
  assert.ok(wav.subarray(44).some((byte) => byte !== 0))
})

test("the transport advances without rendering and preserves step order after a stall", () => {
  const lateness: number[] = []
  const sequencer = createSequencer(false, false, (delay) => lateness.push(delay))
  sequencer.play(true)
  sequencer.advance(0)
  sequencer.advance(50)
  sequencer.advance(500)
  sequencer.advance(501)
  assert.equal(lateness.length, 2)
  assert.ok(lateness[1] > 350)
  const app = createTestApp({ ...sequencer, columns: 80, rows: 24 })
  assert.equal(createAgent(app).snapshot().components[0].state.step, 2)
})

test("MCP batches preview changed pads, cancel cleanly, and reject invalid edits atomically", () => {
  const sequencer = testSequencer()
  const app = createTestApp({ ...sequencer, columns: 80, rows: 24 })
  const state = () => createAgent(app).snapshot().components[0].state
  const tempo = { ref: "sequencer", action: "tempo", args: ["133"] }
  const hat = { ref: "sequencer", action: "pattern", args: ["hat", "16"] }
  assert.equal(sequencer.proposeAgentEdits([tempo, { ...hat, ref: "bad-ref" }]).ok, false)
  assert.equal(state().bpm, 124)
  assert.equal(state().previewPending, false)
  assert.equal(sequencer.proposeAgentEdits([tempo, { ...hat, args: ["hat", "17"] }]).ok, false)
  assert.equal(state().bpm, 124)
  const preview = sequencer.proposeAgentEdits([tempo, hat])
  assert.equal(preview.pending, true)
  app.frame.redraw()
  assert.match(app.screen().join("\n"), /MCP preview/)
  const row = app.find("  hat")!.y
  assert.match(app.screen()[row], /−.*\+/)
  assert.equal(state().bpm, 124)
  assert.deepEqual(state().hat, ["3", "7", "11", "15"])
  app.press("escape")
  assert.equal(state().previewPending, false)
  assert.equal(state().bpm, 124)
  sequencer.proposeAgentEdits([tempo, hat])
  app.press("enter")
  assert.equal(state().bpm, 133)
  assert.deepEqual(state().hat, ["16"])
})

test("the browser ignores unrelated JSON and can audition, queue, and load a saved beat", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pocket-pattern-browser-"))
  const app = createTestApp({ ...createSequencer(false, false, undefined, dir), columns: 80, rows: 24 })
  const state = () => createAgent(app).snapshot().components[0].state
  app.press("p")
  app.press("s")
  app.type(join(dir, "fill.json"))
  app.press("enter")
  writeFileSync(join(dir, "unrelated.json"), "{}")
  app.press("p")
  async function browse() {
    app.press("b")
    for (let i = 0; i < 100 && !app.find("fill.json  108 BPM"); i++) await delay(10)
    assert.ok(app.find("fill.json  108 BPM"))
    assert.equal(app.find("unrelated.json"), null)
    app.press("enter")
    assert.ok(app.find("Audition one bar"))
  }
  await browse()
  app.press("enter")
  assert.ok(app.find("Audio is off"))
  assert.equal(state().preset, "Empty tape")
  app.press("down")
  app.press("down")
  app.press("enter")
  assert.deepEqual(state().queuedPatterns, ["fill.json"])
  await browse()
  app.press("down")
  app.press("enter")
  assert.equal(state().preset, "Broken signal")
})
