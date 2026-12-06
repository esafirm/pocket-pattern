import { matchesShortcut, runApp } from "tui"
import { agentServer } from "tui/agent"
import { createSequencer } from "./sequencer.ts"

const mode = process.argv[2] ?? ""
const measuring = mode === "--measure"
const firstFrame = mode === "--first-frame"
const benchmark = measuring || firstFrame
const sequencer = createSequencer(!benchmark && mode !== "--silent")
const agent = agentServer({
  name: "pocket-pattern",
  allow: (action) => action.ref === "sequencer" &&
    ["pattern", "accent", "tempo", "swing", "transport"].includes(action.action),
})
const elapsed: number[] = []
const drawTimes: number[] = []
if (measuring) sequencer.play(true)

const app = runApp({
  mouse: true,
  fps: firstFrame ? undefined : 60,
  agent: benchmark ? undefined : {
    serve: agent.serve,
    listen: (app) => agent.listen({
      ...app,
      // tui takes a screen snapshot at the end of each act request.
      screen: () => {
        sequencer.finishAgentEdit()
        return app.screen()
      },
    }),
  },
  view: (frame) => {
    if (!measuring) {
      sequencer.view(frame)
      return
    }
    const start = performance.now()
    sequencer.view(frame)
    if (frame.time >= 500) {
      elapsed.push(frame.time)
      drawTimes.push(performance.now() - start)
    }
  },
  keys: (key, frame) => {
    if (matchesShortcut(key, "q")) {
      app.stop()
      return true
    }
    return sequencer.keys(key, frame)
  },
})

if (firstFrame) {
  app.stop()
} else if (measuring) {
  setTimeout(() => {
    app.stop()
    drawTimes.sort((a, b) => a - b)
    const duration = elapsed.at(-1)! - elapsed[0]
    console.log(JSON.stringify({
      frames: elapsed.length,
      fps: (elapsed.length - 1) / (duration / 1000),
      drawP95Ms: drawTimes[Math.floor((drawTimes.length - 1) * 0.95)],
    }))
  }, 3500)
} else if (mode !== "mcp") {
  app.done().then((code) => {
    sequencer.stop()
    process.exit(code)
  })
}
