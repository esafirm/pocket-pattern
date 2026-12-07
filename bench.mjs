import { spawn } from "node:child_process"
import { statSync } from "node:fs"
import { arch, cpus, platform, release } from "node:os"

const native = "./dist/pocket-pattern"
const runs = 20
const timing = process.argv[2] === "--timing"
const dimensions = { columns: 80, rows: 24 }
const variants = [
  { name: "Node.js", argv: [process.execPath, "src/app.ts"] },
  { name: "Native", argv: [native] },
]

const pty = `
set timeout -1
log_user 0
spawn -noecho {*}$argv
log_user 1
expect eof
exit [lindex [wait] 3]
`

function run(argv, mode) {
  const command = ["/bin/sh", "-c", 'stty cols 80 rows 24; exec "$@"', "bench", ...argv, mode]
  return new Promise((resolve, reject) => {
    const started = performance.now()
    const child = spawn("expect", ["/dev/stdin", ...command], {
      env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" },
      stdio: ["pipe", "pipe", "inherit"],
    })
    child.stdin.end(pty)
    let output = ""
    let firstFrameMs = null
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error("Timed out waiting for the terminal app"))
    }, 12000)
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk) => {
      output += chunk
      if (firstFrameMs === null && output.includes("Pocket Pattern") && output.includes("Q quit")) {
        firstFrameMs = performance.now() - started
      }
    })
    child.once("error", (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once("close", (code) => {
      clearTimeout(timer)
      if (code !== 0 || firstFrameMs === null) {
        reject(new Error(`Terminal benchmark failed (${code})\n${output.slice(-500)}`))
        return
      }
      if (mode === "--first-frame") {
        resolve(firstFrameMs)
        return
      }
      const metrics = output.match(/\{"frames":\d+,.*?\}/)
      if (!metrics) reject(new Error("Frame metrics missing from app output"))
      else resolve(JSON.parse(metrics[0]))
    })
  })
}

const bytes = statSync(native).size
const results = []
for (const { name, argv } of variants) {
  if (timing) {
    results.push({ runtime: name, ...await run(argv, "--timing") })
    continue
  }
  await run(argv, "--first-frame")
  const timings = []
  for (let i = 0; i < runs; i++) timings.push(await run(argv, "--first-frame"))
  timings.sort((a, b) => a - b)
  const frame = await run(argv, "--measure")
  results.push({
    runtime: name,
    processToFirstFrameP50Ms: (timings[runs / 2 - 1] + timings[runs / 2]) / 2,
    processToFirstFrameP95Ms: timings[Math.ceil(runs * 0.95) - 1],
    ...frame,
  })
}
console.log(JSON.stringify({
  machine: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0].model, node: process.version },
  dimensions,
  ...(timing ? { load: "6 ms of CPU work every 13 ms for 8 seconds" } : { startupRuns: runs }),
  nativeBytes: bytes,
  results,
}, null, 2))
