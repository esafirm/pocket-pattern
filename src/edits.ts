import { steps, tracks, type Pattern } from "./pattern.ts"

export function parseInteger(value: string, min: number, max: number) {
  if (!/^\d+$/.test(value)) return -1
  const number = Number(value)
  return number >= min && number <= max ? number : -1
}

export function editBeat(pattern: Pattern, action: string, args: readonly string[]) {
  if (action === "pattern" || action === "accent") {
    const row = tracks.indexOf(args[0] ?? "")
    const indexes = args.slice(1).map((arg) => parseInteger(arg, 1, steps))
    if (row < 0 || indexes.includes(-1)) throw new Error("Expected a track followed by steps 1–16.")
    if (action === "accent") {
      pattern.accents[row] = pattern.accents[row].map((_, i) => indexes.includes(i + 1))
      pattern.grid[row] = pattern.grid[row].map((hit, i) => hit || pattern.accents[row][i])
      return `${tracks[row]} accents → ${indexes.join(", ") || "cleared"}`
    }
    pattern.grid[row] = pattern.grid[row].map((_, i) => indexes.includes(i + 1))
    pattern.accents[row] = pattern.accents[row].map((accent, i) => accent && pattern.grid[row][i])
    return `${tracks[row]} → ${indexes.join(", ") || "cleared"}`
  }
  if (action === "tempo") {
    const value = parseInteger(args[0] ?? "", 40, 240)
    if (args.length !== 1 || value < 0) throw new Error("Expected tempo from 40 to 240 BPM.")
    pattern.bpm = value
    return `Tempo → ${value} BPM`
  }
  if (action === "swing") {
    const value = parseInteger(args[0] ?? "", 50, 75)
    if (args.length !== 1 || value < 0) throw new Error("Expected swing from 50 to 75%.")
    pattern.swing = value
    return `Swing → ${value}%`
  }
  throw new Error("Unknown pattern action.")
}

export function previewPrompt(input: string, pattern: Pattern) {
  const changes: string[] = []
  let transport = ""
  for (const raw of input.toLowerCase().split(";")) {
    const clause = raw.trim().replace(/[.!]$/, "")
    if (!clause) continue
    const tempo = /^(?:set tempo to )?(\d+) bpm$/.exec(clause)
    const swing = /^(?:set swing to )?(\d+)% swing$/.exec(clause)
    const house = /^(?:make a )?house beat(?: at (\d+) bpm)?(?: with (\d+)% swing)?$/.exec(clause)
    const replace = /^(?:put |set )?(?:the )?(kick|clap|hat|bass) (?:on|to) (?:steps? )?([\d, ]+)$/.exec(clause)
    const add = /^add (?:a )?(kick|clap|hat|bass) (?:on|at) step (\d+)$/.exec(clause)
    const accent = /^accent (?:the )?(kick|clap|hat|bass) (?:on|at) (?:steps? )?([\d, ]+)$/.exec(clause)
    const clear = /^clear (?:the )?(kick|clap|hat|bass)$/.exec(clause)
    if (house) {
      changes.push(editBeat(pattern, "pattern", ["kick", "1", "5", "9", "13"]))
      changes.push(editBeat(pattern, "pattern", ["clap", "5", "13"]))
      changes.push(editBeat(pattern, "pattern", ["hat", "3", "7", "11", "15"]))
      if (house[1]) changes.push(editBeat(pattern, "tempo", [house[1]]))
      if (house[2]) changes.push(editBeat(pattern, "swing", [house[2]]))
    } else if (tempo) changes.push(editBeat(pattern, "tempo", [tempo[1]]))
    else if (swing) changes.push(editBeat(pattern, "swing", [swing[1]]))
    else if (replace) changes.push(editBeat(pattern, "pattern", [replace[1], ...replace[2].trim().split(/[, ]+/)]))
    else if (add) {
      const row = tracks.indexOf(add[1])
      const active = pattern.grid[row].flatMap((hit, i) => hit ? [String(i + 1)] : [])
      if (!active.includes(add[2])) active.push(add[2])
      changes.push(editBeat(pattern, "pattern", [add[1], ...active]))
    } else if (accent) changes.push(editBeat(pattern, "accent", [accent[1], ...accent[2].trim().split(/[, ]+/)]))
    else if (clear) changes.push(editBeat(pattern, "pattern", [clear[1]]))
    else if (clause === "play" || clause === "start playback") transport = "play"
    else if (clause === "pause" || clause === "pause playback") transport = "pause"
    else throw new Error("Unrecognized request. Try: add a hat on step 16")
    if (changes.length > 8) throw new Error("Use up to eight edits per prompt.")
  }
  if (transport) changes.push("Transport → " + transport)
  if (changes.length === 0) throw new Error("Enter a pattern edit.")
  return { pattern, changes, transport }
}
