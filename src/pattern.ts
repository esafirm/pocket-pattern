import { readdir, readFile, stat } from "node:fs/promises"
import { join } from "node:path"
import { readFileSync, statSync, writeFileSync } from "node:fs"

export const tracks = ["kick", "clap", "hat", "bass"]
export const steps = 16
export const soundNames = [
  ["Deep kick", "Punch kick"],
  ["Room clap", "Dry clap"],
  ["Closed hat", "Open hat"],
  ["Sine bass", "Buzz bass"],
]

export interface Pattern {
  name: string
  bpm: number
  swing: number
  grid: boolean[][]
  accents: boolean[][]
  muted: boolean[]
  sounds: number[]
}

export function stepDuration(bpm: number, swing: number, step: number) {
  const share = step % 2 === 0 ? swing : 100 - swing
  return 30000 / bpm * share / 100
}

export function emptyGrid() {
  return tracks.map(() => Array.from({ length: steps }, () => false))
}

export function readPattern(path: string): Pattern {
  const file = statSync(path)
  if (!file.isFile() || file.size > 65536) throw new Error("Expected a pattern file under 64 KB.")
  return parsePattern(readFileSync(path, "utf8"))
}

function parsePattern(text: string): Pattern {
  const value = JSON.parse(text) as Partial<Pattern> & { version?: number } | null
  if (!value || value.version !== 1 || typeof value.name !== "string" || !/^[ A-Za-z0-9_-]{1,32}$/.test(value.name) ||
      typeof value.bpm !== "number" || !Number.isInteger(value.bpm) || value.bpm < 40 || value.bpm > 240 ||
      typeof value.swing !== "number" || !Number.isInteger(value.swing) || value.swing < 50 || value.swing > 75 ||
      !Array.isArray(value.grid) || value.grid.length !== tracks.length ||
      !value.grid.every((row) => Array.isArray(row) && row.length === steps && row.every((hit) => typeof hit === "boolean")) ||
      !Array.isArray(value.muted) || value.muted.length !== tracks.length || !value.muted.every((mute) => typeof mute === "boolean")) {
    throw new Error("Invalid Pocket Pattern file.")
  }
  const sounds = value.sounds === undefined ? tracks.map(() => 0) : value.sounds
  if (!Array.isArray(sounds) || sounds.length !== tracks.length ||
      !sounds.every((sound, row) => Number.isInteger(sound) && sound >= 0 && sound < soundNames[row].length)) {
    throw new Error("Invalid instrument sounds.")
  }
  const accents = value.accents ?? emptyGrid()
  if (!Array.isArray(accents) || accents.length !== tracks.length ||
      !accents.every((row, track) => Array.isArray(row) && row.length === steps &&
        row.every((on, step) => typeof on === "boolean" && (!on || value.grid![track][step])))) {
    throw new Error("Invalid pattern accents.")
  }
  return { sounds, accents, name: value.name, bpm: value.bpm, swing: value.swing, grid: value.grid, muted: value.muted }
}

export interface SavedPattern {
  label: string
  pattern: Pattern
}

export async function browsePatterns(directory: string): Promise<SavedPattern[]> {
  const names = (await readdir(directory)).filter((name) => name.toLowerCase().endsWith(".json")).sort()
  const entries: SavedPattern[] = []
  for (const name of names) {
    try {
      const path = join(directory, name)
      const file = await stat(path)
      if (!file.isFile() || file.size > 65536) continue
      const pattern = parsePattern(await readFile(path, "utf8"))
      entries.push({ label: name.replace(/[\x00-\x1f\x7f]/g, "?"), pattern })
    } catch {
      // A folder can also contain unrelated JSON files.
    }
  }
  return entries
}

export function savePattern(path: string, pattern: Pattern) {
  writeFileSync(path, JSON.stringify({ version: 1, ...pattern }, null, 2) + "\n", { flag: "wx" })
}
