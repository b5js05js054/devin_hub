import type { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import type { Config as SshConfig } from '@deepseek-ai/dsh-ssh'
import { openSshWorkspace } from '../src/providers.ts'
import { WorkspaceDesk, type WorkspaceChoice } from '../src/workspace.ts'

const fixture = vi.hoisted(() => ({ chosen: [] as string[], life: new AbortController(), calls: [] as string[] }))
vi.mock('@deepseek-ai/dsh-ssh', async () => {
  const { Service } = await import('@deepseek-ai/cordis')
  class Channel extends Service {
    readonly ready = Promise.resolve({ workspace: '/verified/notes' })
    readonly disconnected = fixture.life.signal
    constructor(ctx: Context, config: SshConfig) {
      super(ctx, 'ssh'); fixture.chosen.push(config.workspace)
    }
    async request<T>(method: string, params: Record<string, unknown>, result: { parse(input: unknown): T }): Promise<T> {
      this.disconnected.throwIfAborted(); fixture.calls.push(method)
      if (method === 'executable') { expect(params.command).toBe('fixture-notes'); return result.parse('/fixture/notes') }
      if (method === 'fs.resolve') {
        const path = params.path === 'note.txt' && params.cwd === '/verified/notes' ? '/verified/notes/note.txt' : params.path
        return result.parse({ targetKey: path, displayPath: path })
      }
      const target = params.target as { targetKey: string }
      if (method === 'fs.stat') return result.parse({ type: target.targetKey === '/verified/notes' ? 'directory' : 'file', version: 'fixture-v1' })
      if (method === 'fs.readBytes' && target.targetKey === '/verified/notes/note.txt') return result.parse(Buffer.from('Through SSH filesystem').toString('base64'))
      throw Error('Unsupported fixture operation')
    }
  }
  return { default: Channel }
})

it('mounts SSH filesystem and subprocess providers only for the selected target, using the helper-confirmed directory', async () => {
  const row: WorkspaceChoice = { id: 'notes', label: 'Notes', ssh: { host: '-invalid-in-real-ssh', workspace: '/deployment/notes', helper: '/fixture/helper', helperHash: 'a'.repeat(64), launch: { kind: 'executable' } }, language: { servers: { notes: { command: 'fixture-notes', extensionToLanguage: { '.txt': 'plaintext' } } } } }
  const desk = new WorkspaceDesk([row, { ...row, id: 'untouched', ssh: { ...row.ssh, workspace: '/never-connected' } }], openSshWorkspace, { terminalGraceMs: 1000, maxFileBytes: 4096 })
  try {
    expect(fixture.chosen).toEqual([])
    const session = await desk.connect('notes')
    expect(fixture.chosen).toEqual(['/deployment/notes'])
    expect(session.identity.directory).toBe('/verified/notes')
    expect((await session.read('note.txt')).text).toBe('Through SSH filesystem')
    expect(fixture.calls).toContain('executable')
    fixture.life.abort(new Error('Helper lost'))
    await expect(session.read('note.txt')).rejects.toThrow('Helper lost')
  } finally { await desk.disconnect() }
})
