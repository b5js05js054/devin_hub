/** Commands issued by the person at the local console. No tool or RPC registration. */
import { stripVTControlCharacters } from 'node:util'
import type { WorkspaceDesk, WorkspaceSession } from './workspace.ts'

/** Terminal ownership stays with the profile runner. A non-interactive caller may list choices. */
export interface ConsolePort {
  interactive: boolean
  print(message: string): void
  ask(prompt: string, signal: AbortSignal): Promise<string | undefined>
  terminal(session: WorkspaceSession): Promise<void>
}

const help = 'list  |  connect ID  |  ls [dir]  |  read FILE  |  save  |  symbols FILE  |  terminal  |  preview [FILE.html]  |  disconnect  |  quit'

function display(value: string): string {
  return stripVTControlCharacters(value).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu, '\uFFFD')
}

/**
 * Drive a local operator's menu until EOF, shutdown or quit. A new connection requires an explicit ID.
 * @param desk - deployment-owned list and connection lifetimes.
 * @param args - app arguments after profile selection.
 * @param port - the launcher process's local terminal.
 * @param stop - profile disposal signal.
 * @returns the requested process exit status.
 */
export async function runWorkspaceConsole(desk: WorkspaceDesk, args: readonly string[], port: ConsolePort, stop: AbortSignal): Promise<number> {
  const list = () => { for (const row of desk.choices()) port.print(display(row.id + '  ' + row.label + '  ' + row.host + '  ' + row.directory)) }
  if (args.length === 1 && args[0] === '--list') { list(); return 0 }
  if (args.length === 1 && args[0] === '--help') { port.print('SSH development workspaces\n--list  Show configured targets\n' + help); return 0 }
  if (args.length || !port.interactive) { port.print('Use --list or start this profile in an interactive terminal.'); return 2 }
  port.print('SSH development workspaces'); list(); port.print(help)
  let session: WorkspaceSession | undefined
  let document: Awaited<ReturnType<WorkspaceSession['read']>> | undefined
  try {
    while (!stop.aborted) {
      const identity = session?.identity
      const prefix = identity && !session?.signal.aborted ? display(identity.id + '@' + identity.host + ' ' + identity.directory + ' #' + identity.generation.slice(0, 8)) : 'disconnected'
      const line = await port.ask(prefix + ' > ', stop)
      if (line === undefined || stop.aborted) break
      const input = line.trim()
      if (!input) continue
      const space = input.indexOf(' ')
      const command = space < 0 ? input : input.slice(0, space)
      const arg = space < 0 ? '' : input.slice(space + 1).trim()
      if (command === 'quit') break
      try {
        if (command === 'help') { port.print(help); continue }
        if (command === 'list') { list(); continue }
        if (command === 'disconnect') {
          await desk.disconnect(); session = undefined; document = undefined
          continue
        }
        if (command === 'connect') {
          if (session?.signal.aborted) { await desk.disconnect(); session = undefined; document = undefined }
          session = await desk.connect(arg)
          session.signal.addEventListener('abort', () => { port.print('Workspace disconnected. Remote outcomes may be unknown. Reconnect and reopen files.') }, { once: true })
          continue
        }
        if (!session || session.signal.aborted) throw new Error('Select a workspace with connect ID.')
        switch (command) {
          case 'ls': port.print((await session.list(arg || '.')).map(display).join('\n')); break
          case 'read':
            document = undefined
            document = await session.read(arg)
            port.print(display(document.text)); break
          case 'save': {
            if (!document) throw new Error('Read the file before saving it.')
            const text = await port.ask('Replacement text, as one JSON string (empty line cancels) > ', AbortSignal.any([stop, session.signal]))
            if (!text) break
            const replacement: unknown = JSON.parse(text)
            if (typeof replacement !== 'string') throw new Error('Enter a JSON string. Use \\n for a newline.')
            await document.save(replacement); document = undefined; port.print('Saved.'); break
          }
          case 'symbols': {
            const result = await session.symbols(arg)
            if (result.kind !== 'symbols') throw new Error('Unexpected language server response.')
            port.print(result.symbols.length ? result.symbols.map(symbol => display(symbol.name) + '  ' + display(symbol.kind) + '  ' + (symbol.range.start.line + 1)).join('\n') : 'No symbols.'); break
          }
          case 'terminal':
            port.print('Remote terminal. Press Ctrl+] to close it.'); await port.terminal(session); break
          case 'preview': port.print(await session.preview(arg || undefined)); break
          default: port.print(help)
        }
      } catch (error) { port.print(display(error instanceof Error ? error.message : 'Workspace operation failed.')) }
    }
    return 0
  } finally { await desk.disconnect() }
}
