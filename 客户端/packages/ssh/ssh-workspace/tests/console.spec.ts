import { expect, it } from 'vitest'
import { runWorkspaceConsole, type ConsolePort } from '../src/console.ts'
import { WorkspaceDesk, type WorkspaceChoice } from '../src/workspace.ts'

const row: WorkspaceChoice = { id: 'notes', label: 'User notes', ssh: { host: 'notes-alias', workspace: '/authorized/notes', helper: '/private/tool', helperHash: 'f'.repeat(64), launch: { kind: 'executable' } }, language: { servers: { notes: { command: '/remote/language', extensionToLanguage: { '.txt': 'plaintext' } } } } }
function setup(lines: string[], interactive = true) {
  const log: string[] = []; const attempts: string[] = []
  const desk = new WorkspaceDesk([row], async item => { attempts.push(item.id); throw new Error('test transport unavailable') }, { maxFileBytes: 1024, terminalGraceMs: 1000 })
  const port: ConsolePort = { interactive, print: msg => { log.push(msg) }, ask: async () => lines.shift(), terminal: async () => { throw Error('Unexpected terminal') } }
  return { log, attempts, desk, port }
}
it('lists recognizable authorized targets without allocating a transport or disclosing helper details', async () => {
  const f = setup([], false)
  expect(await runWorkspaceConsole(f.desk, ['--list'], f.port, new AbortController().signal)).toBe(0)
  expect(f.log.join(' ')).toContain('notes-alias'); expect(f.log.join(' ')).toContain('/authorized/notes'); expect(f.log.join(' ')).not.toContain('/private/tool')
  expect(f.attempts).toEqual([])
})
it('requires the direct terminal to choose an existing ID, with no default or automatic retry', async () => {
  const f = setup(['', 'connect other', 'connect notes', 'quit'])
  expect(await runWorkspaceConsole(f.desk, [], f.port, new AbortController().signal)).toBe(0)
  expect(f.attempts).toEqual(['notes'])
  expect(f.log.join(' ')).toContain('notes-alias'); expect(f.log.join(' ')).toContain('test transport unavailable')
  for (const [args, tty] of [[['--host=other'], true], [[], false]] as const) {
    const bad = setup(['connect notes'], tty)
    expect(await runWorkspaceConsole(bad.desk, args, bad.port, new AbortController().signal)).not.toBe(0)
    expect(bad.attempts).toEqual([])
  }
})
