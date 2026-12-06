# Pocket Pattern

A 16-step terminal drum machine you can play with a mouse, a keyboard, or an MCP client. Built with Vercel Labs’ [`tui`](https://github.com/vercel-labs/tui) and compiled to a native executable with [`scriptc`](https://www.npmjs.com/package/scriptc).

- Four synthesized voices at 48 kHz with a live waveform, tempo, and swing.
- Three presets, per-track mutes, and live pad editing.
- Structured MCP snapshots and validated actions that update the running sequencer.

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

Press **Space** to play or pause. Use the arrow keys and **Enter** to edit a step, or click a pad. **M** or a click on the track name toggles mute. **P** cycles presets, **+/-** sets tempo, **[/]** sets swing, **A** toggles audio, and **Q** quits.

## MCP

Start Pocket Pattern first. Configure your MCP client to launch the same binary with `mcp` as its argument. Use the absolute path to the executable.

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

The MCP server connects to the most recently started local instance for your user. Call `snapshot` to read the tempo, swing, playhead, mutes, and active steps. Pass one or more steps to `act`:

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

The benchmark starts each runtime 20 times in an 80×24 pseudo-terminal and measures from process launch through receipt of the first frame. It includes the PTY harness startup. Frame rate and p95 view time come from a three-second window of silent playback after warmup. View time includes the sequencer and mixer when a step advances. The pseudo-terminal measures frame delivery without a terminal emulator’s paint time.

Measured on an Apple M1 Pro (macOS arm64) with Node.js 26.13.0.

| Runtime | First frame p50 | First frame p95 | Playback | View time p95 |
| --- | ---: | ---: | ---: | ---: |
| Node.js | 177.8 ms | 180.1 ms | 60.0 fps | 0.96 ms |
| Native | 25.0 ms | 27.4 ms | 60.0 fps | 0.89 ms |

The stripped executable is **2,375,424 bytes (2.38 MB)** and starts **7.1× faster** at the median in this harness. The reference post reports a 2.2 MB executable for its demo.

Pocket Pattern was inspired by [the TR-808 terminal demo](https://x.com/RaillyHugo/status/2129426169153908783). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependencies.
