# Pocket Pattern

A 16-step drum machine for your terminal. Lay down a beat with your keyboard or mouse, or ask an MCP agent for a fill and review the changes while the beat plays.

![Pocket Pattern during playback with the Hat voice selected and the latest MCP edit visible](docs/pocket-pattern.png)

[Watch the 12-second demo with sound](docs/pocket-pattern-demo.mp4?raw=1)

- **Play.** Shape kick, clap, hat, and bass with swappable sounds, accents, tempo, and swing.
- **Edit live.** Preview the pads an agent wants to change. Apply the whole batch with **Enter** or dismiss it with **Esc**.
- **Keep the take.** Save patterns, audition and queue fills, or export a one-bar 48 kHz WAV.

Built with Vercel Labs’ [`tui`](https://github.com/vercel-labs/tui) and compiled with [`scriptc`](https://www.npmjs.com/package/scriptc).

## Run

Use Node.js 24 or later and a terminal at least 44 columns by 16 rows. Install FFmpeg 5 or later with `ffplay` on your PATH for audio. Use `--silent` for visual-only playback.

```sh
npm ci
npm start
```

To build with the local native toolchain:

```sh
npm run build
./dist/pocket-pattern
```

Press **Space** to play or pause. Pick a voice with **1–4**, **↑/↓**, or the Voice buttons. Use **←/→** and **Enter** to edit a step, or click a pad. **M** or a click on the track name toggles mute. **P** cycles presets, **+/-** sets tempo, **[/]** sets swing, **A** toggles audio, and **Q** quits.

Use **S** to save a new JSON pattern file and **L** to load one. Enter a file path in the dialog. The file stores the grid, tempo, swing, and track mutes. Choose an unused path when saving.

Press **U** to undo and **R** to redo pattern changes. Each accepted MCP batch is one undo step.

Press **I** to choose a sound for the selected track. **↑/↓** auditions the highlighted sound when audio is enabled. **Enter** applies it and **Esc** cancels. Sound choices are saved with the pattern.

Press **X** to toggle an accent on the current pad. Accents play louder, appear as a plus on the grid, and are saved with the pattern. MCP clients can use `accent` with a track name and its accented steps.

Press **B** to browse saved JSON patterns in your current directory. Select a pattern and choose **Audition**, **Load now**, or **Queue for next bar**. Audition plays one bar without changing the live pattern. Set `POCKET_PATTERN_LIBRARY` to browse another folder.

Press **C** to queue a saved pattern for the next bar, and repeat to chain more. Each queued pattern plays for one bar and the last pattern loops. **Shift+C** clears the waiting patterns.

Press **W** to export the current pattern as a one-bar 48 kHz mono WAV. The export includes the current tempo, swing, sound choices, accents, and mutes. Choose an unused output path.

## Prompt the drum machine

Press **/** in Pocket Pattern to enter a local prompt. Try `Add a hat on step 16; 128 BPM; 57% swing` or `Make a house beat at 128 BPM; play`. Enter previews the edits, Enter again applies them, and Esc cancels. Local prompts support house beats, track steps, tempo, swing, and transport without an AI service. Use an MCP client for open-ended requests.

Build and start Pocket Pattern in one terminal. Leave it running while you prompt it.

```sh
npm ci
npm run build
./dist/pocket-pattern
```

In another terminal, from the project directory, register the MCP server with Codex and start a session.

```sh
codex mcp add pocket-pattern -- "$PWD/dist/pocket-pattern" mcp
codex
```

Paste a prompt into Codex. The MCP client interprets the request and edits the live sequencer.

> Use Pocket Pattern to make a house beat at 128 BPM with 57% swing. Put the kick on 1, 5, 9, and 13, clap on 5 and 13, and hats on 3, 7, 11, 15, and 16. Keep the bass pattern and start playback.

> Read the current Pocket Pattern beat. Add a hat on step 16 and leave everything else as it is.

> Pause Pocket Pattern and tell me which steps are active on each track.

Each MCP request previews its edits in the sequencer. The grid marks added, removed, and accented pads. Press **Enter** to apply the batch, **Esc** to discard it, or **U** to undo it after applying.

![A pending MCP edit highlights nine changed pads while the original beat plays](docs/mcp-preview.png)

### Other MCP clients

Configure a local stdio server with the absolute binary path and the `mcp` argument. For clients that use `mcpServers` JSON:

```json
{
  "mcpServers": {
    "pocket-pattern": {
      "command": "/absolute/path/to/pocket-pattern/dist/pocket-pattern",
      "args": ["mcp"]
    }
  }
}
```

### MCP tools

The MCP server connects to the most recently started local instance for your user. Call `snapshot` to read the tempo, swing, playhead, mutes, active steps, and command syntax. Pass one or more steps to `act`. The whole batch is validated before it is shown. A response with `pending: true` is waiting for terminal approval. A rejected batch leaves the live state intact.

```json
{
  "steps": [
    { "ref": "sequencer", "action": "tempo", "args": ["128"] },
    { "ref": "sequencer", "action": "swing", "args": ["57"] },
    { "ref": "sequencer", "action": "pattern", "args": ["hat", "3", "7", "11", "15", "16"] },
    { "ref": "sequencer", "action": "transport", "args": ["play"] }
  ]
}
```

`pattern` replaces a track’s steps. Pass the track name alone to clear it. Track names are `kick`, `clap`, `hat`, and `bass`. `transport` accepts `play` and `pause`.

## Benchmark

```sh
npm test
npm run build
npm run bench  # requires expect
```

The benchmark starts each runtime 20 times in an 80×24 pseudo-terminal and measures from process launch through receipt of the first frame. It includes the PTY harness startup. Frame rate and p95 view time come from a three-second window of silent playback after warmup. View time measures terminal drawing. The playback timer schedules and mixes audio independently of the renderer. The pseudo-terminal measures frame delivery without a terminal emulator’s paint time.

Measured on an Apple M1 Pro (macOS arm64) with Node.js 26.13.0.

| Runtime | First frame p50 | First frame p95 | Playback | View time p95 |
| --- | ---: | ---: | ---: | ---: |
| Node.js | 187.2 ms | 194.2 ms | 60.0 fps | 0.47 ms |
| Native | 26.1 ms | 27.6 ms | 60.0 fps | 0.38 ms |

The stripped executable is **2,748,848 bytes (2.75 MB)** and starts **7.2× faster** at the median in this harness. The reference post reports a 2.2 MB executable for its demo.

Run `node bench.mjs --timing` to measure step scheduling under 6 ms of periodic CPU work every 13 ms for eight seconds. On the M1 Pro, the native build dispatched 67 steps with **6.76 ms p95 lateness** and **7.64 ms maximum lateness**. This measures when the scheduler generates a PCM block. Audio-device latency depends on FFmpeg and the output device.

Pocket Pattern was inspired by [the TR-808 terminal demo](https://x.com/RaillyHugo/status/2129426169153908783). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependencies.
