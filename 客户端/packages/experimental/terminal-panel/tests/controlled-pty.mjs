/** External PTY child with observable readiness and a normal human-controlled exit. */
import { createInterface } from 'node:readline'

const lines = createInterface({ input: process.stdin, terminal: false })
console.log('PANEL_CHILD_READY')
lines.on('line', line => {
  if (line === 'PANEL_CHILD_STOP') {
    lines.close()
    process.stdin.pause()
    return
  }
  console.log(`PANEL_CHILD_RECEIVED:${line}`)
})
