import { listenForAgents, serveMcp } from "#pocket-tui-transport"
import { createAgent, type AgentStep } from "tui/agent"
import type { AppAgent } from "tui"

const name = "pocket-pattern"

export function patternAgent(propose: (steps: readonly AgentStep[]) => { ok: boolean; error: string; pending: boolean; preview: string[] }): AppAgent {
  return {
    serve: () => {
      if (process.argv[2] !== "mcp") return false
      serveMcp(name)
      return true
    },
    listen: (app) => {
      const agent = createAgent(app)
      listenForAgents(name, (tool, steps) => {
        if (tool === "snapshot") return JSON.stringify(agent.snapshot())
        if (tool !== "act") return JSON.stringify({ ok: false, error: "Unknown tool." })
        const result = propose(steps)
        app.frame.redraw()
        const message = result.pending ? "Preview ready. Press Enter in Pocket Pattern to apply, or Esc to cancel." : result.error
        return JSON.stringify({ ...result, message, changes: [], snapshot: agent.snapshot() })
      })
    },
  }
}
