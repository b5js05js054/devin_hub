import { access, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [mode, root] = process.argv.slice(2)
if ((mode !== 'terminate' && mode !== 'dispose') || root === undefined) {
  throw new Error('usage: terminal-native-host.ts <terminate|dispose> <owned-directory>')
}

function phase(name: string, detail: object = {}): void {
  console.log(JSON.stringify({ phase: name, host: process.pid, ...detail }))
}

async function waitForGate(name: string): Promise<void> {
  for (;;) {
    try {
      await access(join(root as string, name))
      return
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

// The parent captures this helper's identity before allowing any PTY process to start.
phase('waiting-start', { execPath: process.execPath, node: process.versions.node, electron: process.versions.electron })
await waitForGate('start')
phase('start-gate-open')
const { Context } = await import('@deepseek-ai/cordis')
phase('cordis-imported')
const { default: LocalSubprocessRuntime } = await import('@deepseek-ai/dsh-subprocess-local')
phase('provider-imported')
const ctx = new Context()
const fiber = await ctx.plugin(LocalSubprocessRuntime)
phase('provider-loaded')
try {
  const argv = [process.execPath, fileURLToPath(new URL('./managed-tree.ts', import.meta.url)), join(root, 'tree.json')]
  phase('pty-allocating', { argv, cwd: root })
  const handle = await ctx.subprocess.spawnTerminal({
    argv,
    cwd: root, rows: 24, cols: 80, terminalType: 'dumb', graceMs: 100,
  })
  phase('pty-allocated', { pid: handle.pid })
  handle.output.on('data', (chunk: Buffer) => { phase('pty-output', { text: chunk.toString().slice(-2_048) }) })
  void handle.done.then(
    (outcome) => { phase('pty-done', { outcome }) },
    (error: unknown) => { phase('pty-failed', { error: String(error) }) },
  )
  const startupProbe = setInterval(() => {
    phase('waiting-proceed', { pid: handle.pid, resources: process.getActiveResourcesInfo() })
  }, 1_000)
  try { await waitForGate('proceed') } finally { clearInterval(startupProbe) }
  phase('proceed-gate-open', { pid: handle.pid, mode })
  if (mode === 'terminate') await handle.terminate()
  else await fiber.dispose()
  phase('cleanup-settled')
  const outcome = await handle.done
  await writeFile(join(root, 'cleaned.json'), JSON.stringify({ pid: handle.pid, outcome }))
  phase('cleanup-receipt-written')
} finally {
  phase('provider-disposing')
  await fiber.dispose()
  phase('provider-disposed', { resources: process.getActiveResourcesInfo() })
}
// Natural exit, rather than process.exit(), proves that ConPTY workers and pipes no longer retain the helper.
