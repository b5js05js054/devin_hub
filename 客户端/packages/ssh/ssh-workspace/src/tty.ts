/** Direct TTY adapter for profile prompts and remote PTY attachment. */
import { createInterface } from 'node:readline'
import { StringDecoder } from 'node:string_decoder'
import type { ConsolePort } from './console.ts'
import type { WorkspaceSession } from './workspace.ts'

function ask(prompt: string, signal: AbortSignal): Promise<string | undefined> {
  if (signal.aborted || process.stdin.readableEnded) return Promise.resolve(undefined)
  return new Promise(resolve => {
    const lines = createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 0 })
    const close = () => lines.close()
    lines.once('close', () => { signal.removeEventListener('abort', close); resolve(undefined) })
    lines.once('SIGINT', close)
    signal.addEventListener('abort', close, { once: true })
    lines.question(prompt, answer => { resolve(answer); close() })
  })
}

async function terminal(session: WorkspaceSession): Promise<void> {
  const { stdin, stdout } = process
  const handle = await session.terminal(stdout.columns || 80, stdout.rows || 24)
  const wasRaw = stdin.isRaw
  const finish = Promise.withResolvers<void>()
  const leave = () => finish.resolve()
  const detach = () => { handle.output.unpipe(stdout); leave() }
  const resized = () => { void handle.resize(stdout.columns || 80, stdout.rows || 24).catch(finish.reject) }
  const decoder = new StringDecoder('utf8')
  const input = (chunk: Buffer | string) => {
    stdin.pause()
    const text = typeof chunk === 'string' ? chunk : decoder.write(chunk)
    const cut = text.indexOf('\x1d')
    const before = cut < 0 ? text : text.slice(0, cut)
    void (before ? handle.write(before) : Promise.resolve()).then(() => {
      if (cut >= 0) leave(); else if (!session.signal.aborted && attached) stdin.resume()
    }, finish.reject)
  }
  let attached = true
  try {
    session.signal.throwIfAborted()
    session.signal.addEventListener('abort', detach, { once: true })
    stdin.setRawMode(true); stdin.on('data', input); stdin.once('end', leave); stdin.resume()
    stdout.on('resize', resized); handle.output.pipe(stdout, { end: false })
    await Promise.race([handle.done, finish.promise])
  } finally {
    attached = false
    session.signal.removeEventListener('abort', detach)
    stdin.off('data', input); stdin.off('end', leave); stdin.pause(); stdin.setRawMode(wasRaw)
    stdout.off('resize', resized); handle.output.unpipe(stdout)
    if (!session.signal.aborted) await handle.terminate()
  }
}

/**
 * Bind the operator console to this process's input and output streams.
 * @returns the TTY attachment and prompt adapter.
 */
export function processConsole(): ConsolePort {
  return { interactive: !!(process.stdin.isTTY && process.stdout.isTTY), print: message => { process.stdout.write(message + '\n') }, ask, terminal }
}
