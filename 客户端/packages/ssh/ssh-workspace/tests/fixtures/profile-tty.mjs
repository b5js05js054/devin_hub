// Drive the built dsh prompt in a real PTY from a disposable test process.
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'

async function verify() {
  const ctx = new Context()
  try {
    await ctx.plugin(LocalSubprocessRuntime)
    const terminal = await ctx.subprocess.spawnTerminal({
      argv: [process.execPath, process.argv[2], '--profile', 'ssh-workspace'], cwd: process.env.DSH_HOME,
      env: { DSH_HOME: process.env.DSH_HOME },
      rows: 30, cols: 180, terminalType: 'xterm-256color', graceMs: 1000,
    })
    try {
      let screen = ''
      const prompt = Promise.withResolvers()
      const nextPrompt = Promise.withResolvers()
      const denied = 'Choose a workspace ID from the list.'
      terminal.output.on('data', chunk => {
        screen += String(chunk)
        if (screen.includes('disconnected >')) prompt.resolve()
        const rejectedAt = screen.indexOf(denied)
        if (rejectedAt >= 0 && screen.indexOf('disconnected >', rejectedAt) >= 0) nextPrompt.resolve()
      })
      const deadline = new Promise((_, reject) => {
        AbortSignal.timeout(25_000).addEventListener('abort', () => reject(new Error('Interactive workspace prompt timed out')), { once: true })
      })
      await Promise.race([prompt.promise, deadline])
      await terminal.write('connect not-configured\r')
      await Promise.race([nextPrompt.promise, deadline])
      await terminal.write('quit\r')
      const outcome = await Promise.race([terminal.done, deadline])
      assert.equal(outcome.exitCode, 0)
    } finally { await terminal.terminate() }
  } finally { await ctx.fiber.dispose() }
}

// The Windows native PTY driver has a worker of its own. The dsh process and terminal have been joined above.
try { await verify(); process.exit(0) }
catch (error) { console.error(error); process.exit(1) }
