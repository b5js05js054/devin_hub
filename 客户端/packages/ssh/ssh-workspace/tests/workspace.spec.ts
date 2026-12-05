import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { createHash } from 'node:crypto'
import { PassThrough } from 'node:stream'
import { expect, it, onTestFinished } from 'vitest'
import { processConsole } from '../src/tty.ts'
import { FsTargetKey, FsVersion, type FsTarget } from '@deepseek-ai/dsh-fs'
import { request } from 'node:http'
import { WorkspaceDesk, type World, type WorkspaceChoice } from '../src/workspace.ts'

const root = '/projects/notes'
const target = (p: string): FsTarget => ({ targetKey: FsTargetKey(p), displayPath: p })
const choice: WorkspaceChoice = { id: 'notes', label: 'Notes', ssh: { host: 'notes-alias', workspace: root, launch: { kind: 'executable' }, helper: '/installed/helper', helperHash: 'a'.repeat(64) }, language: { servers: { notes: { command: 'notes-lsp', extensionToLanguage: { '.txt': 'plaintext' } } } } }

// Only the two named fixture files have a host mapping. No SSH lookup or connection is available.
async function fixture(onInput?: (text: string) => void) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-notes-'))
  const files: Record<string, string> = { [root + '/note.txt']: join(directory, 'note.txt'), [root + '/page.html']: join(directory, 'page.html') }
  await writeFile(files[root + '/note.txt']!, 'Local fixture text')
  await writeFile(files[root + '/page.html']!, '<article><h1>Local fixture page</h1></article>')
  let calls = 0
  let disposed = 0
  let controller = new AbortController()
  const open = async (): Promise<World> => {
    calls++
    controller = new AbortController()
    const local = (t: FsTarget) => {
      const f = files[t.targetKey]
      if (!f) throw Error('Unknown fixture file')
      return f
    }
    const bytes = (t: FsTarget) => readFile(local(t))
    const version = async (t: FsTarget) => FsVersion(createHash('sha256').update(await bytes(t)).digest('hex'))
    return { root, signal: controller.signal, close: async () => { disposed++ }, fs: {
      resolve: async (p, o) => target(p === 'outside-link' ? '/outside/file' : posix.resolve(o?.cwd ?? '/wrong-fallback', p)),
      processPath: t => String(t.targetKey), contains: (a, b) => b.targetKey === a.targetKey || b.targetKey.startsWith(a.targetKey + '/'),
      stat: async t => t.targetKey === root ? { type: 'directory', version: FsVersion('dir') } : { type: 'file', version: await version(t) },
      listDir: async t => { expect(t.targetKey).toBe(root); return [{ name: 'note.txt', type: 'file', target: target(root + '/note.txt') }] },
      readBytes: async (t, _s, max) => { const b = await bytes(t); if (b.length > max) throw Error('too large'); return b },
      writeText: async (t, content, expected, _signal, policy) => {
        expect(policy).toEqual({ mode: 'workspace-write', workspaceRoot: root })
        if (expected?.kind !== 'replaceIfVersion' || await version(t) !== expected.version) throw Error('File changed')
        const before = String(await bytes(t)); await writeFile(local(t), content)
        return { operation: 'update', before, after: content, version: await version(t) }
      },
    }, lsp: { query: async q => {
      expect(q.workspaceRoot).toBe(root); expect(q.filePath).toBe(root + '/note.txt'); expect(q.operation).toBe('documentSymbol')
      return { kind: 'symbols', symbols: [{ name: String(await bytes(target(q.filePath))), kind: 'string', range: { start: { line: 1, character: 1 }, end: { line: 1, character: 6 } }, depth: 0 }] }
    } }, subprocess: {
      resolveExecutable: async () => { throw Error('Unconfigured preview service') },
      spawn: () => { throw Error('Unexpected fixture process') },
      terminalEnvironment: async () => ({ platform: 'posix', defaultShell: '/bin/sh' }),
      spawnTerminal: async spec => {
        const output = new PassThrough(); const done = Promise.withResolvers<{ exitCode: number; signal: null }>()
        expect(spec.argv).toEqual(['/bin/sh']); expect(spec.cwd).toBe(root)
        return { pid: 1, output, done: done.promise, write: async line => { onInput?.(line); if (line === 'pwd\n') output.write(spec.cwd) }, resize: async () => {}, inspectActivity: async () => ({ state: 'idle', revision: 1 }), inspectForeground: async () => undefined, signalForeground: async () => 1, terminate: async () => { done.resolve({ exitCode: 0, signal: null }); output.end() } }
      },
    } }
  }
  const desk = new WorkspaceDesk([choice], open, { maxFileBytes: 4096, terminalGraceMs: 1000 })
  onTestFinished(async () => { try { await desk.disconnect() } finally { await rm(directory, { recursive: true, force: true }) } })
  return { desk, calls: () => calls, disposed: () => disposed, lose: () => controller.abort(new Error('Fixture disconnected')), page: files[root + '/page.html']!, note: files[root + '/note.txt']!, open }
}

it('lists only configured targets and opens exactly one explicitly selected workspace', async () => {
  const f = await fixture()
  expect(f.desk.choices()).toEqual([{ id: 'notes', label: 'Notes', host: 'notes-alias', directory: root }])
  await expect(f.desk.connect('other')).rejects.toThrow()
  expect(f.calls()).toBe(0)
  const first = await f.desk.connect('notes')
  expect(first.identity).toMatchObject({ id: 'notes', host: 'notes-alias', directory: root })
  await expect(f.desk.connect('notes')).rejects.toThrow()
  expect(f.calls()).toBe(1)
  expect(await first.list('.')).toContain('note.txt')
  const doc = await first.read('note.txt')
  expect(doc.text).toBe('Local fixture text')
  await doc.save('Revised fixture'); expect(await readFile(f.note, 'utf8')).toBe('Revised fixture')
  await expect(doc.save('stale')).rejects.toThrow()
  expect(await first.symbols('note.txt')).toMatchObject({ symbols: [{ name: 'Revised fixture' }] })
  const terminal = await first.terminal(80, 24)
  await terminal.write('pwd\n'); expect(String(terminal.output.read())).toBe(root)
  await terminal.terminate()
})

it('stops every old entry on transport loss and issues a fresh generation only on human reconnect', async () => {
  const f = await fixture(); const first = await f.desk.connect('notes')
  const doc = await first.read('note.txt'); const terminal = await first.terminal(80, 24)
  const url = await first.preview('page.html')
  expect(new URL(url).hostname).toBe('127.0.0.1')
  const page = await (await fetch(url)).text()
  expect(page).toContain('Local fixture page')
  for (const text of [first.identity.host, first.identity.directory, first.identity.generation.slice(0, 8)]) expect(page).toContain(text)
  f.lose(); expect(first.signal.aborted).toBe(true)
  await f.desk.disconnect(); expect(f.disposed()).toBe(1); expect(f.calls()).toBe(1)
  const second = await f.desk.connect('notes')
  expect(second.identity.generation).not.toBe(first.identity.generation)
  for (const op of [() => first.list('.'), () => first.read('note.txt'), () => doc.save('stale'), () => first.symbols('note.txt'), () => first.terminal(80, 24), () => terminal.write('pwd\n'), () => first.preview('page.html')]) {
    await expect(op()).rejects.toThrow()
  }
  await expect(fetch(url)).rejects.toThrow(); expect(await readFile(f.note, 'utf8')).toBe('Local fixture text')
})

it('keeps file, language and preview reads within the canonical provider directory', async () => {
  const f = await fixture(); const s = await f.desk.connect('notes')
  for (const path of ['../other', '/outside/file', 'outside-link']) {
    for (const op of [() => s.read(path), () => s.symbols(path), () => s.preview(path)]) await expect(op()).rejects.toThrow()
  }
  await expect(s.preview('note.txt')).rejects.toThrow()
  const url = await s.preview('page.html')
  expect((await fetch(url, { method: 'POST' })).status).not.toBe(200)
  expect((await fetch(new URL('/other', url))).status).toBe(404)
  const badHost = await new Promise(resolve => { const req = request(url, { headers: { host: 'other.invalid' } }, res => { res.resume(); resolve(res.statusCode) }); req.end() })
  expect(badHost).not.toBe(200)
  await writeFile(f.page, '<h1>Fresh content</h1><meta http-equiv="refresh" content="0;url=/unwanted"><a href="/unwanted">link</a><script>badContent()</script>')
  const res = await fetch(url); const html = await res.text()
  expect(html).toContain('Fresh content'); expect(html).not.toContain('badContent'); expect(html).not.toContain('/unwanted')
  expect(res.headers.get('Cache-Control')).toContain('no-store')
  expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'none'")
})

it('retains UTF-8 input split between TTY chunks and detaches at Ctrl+]', async () => {
  let received = ''
  const f = await fixture(text => { received += text })
  const session = await f.desk.connect('notes')
  const stdin = Object.assign(new PassThrough(), { isRaw: false, setRawMode(on: boolean) { this.isRaw = on } })
  const stdout = new PassThrough()
  const previousInput = Object.getOwnPropertyDescriptor(process, 'stdin')!
  const previousOutput = Object.getOwnPropertyDescriptor(process, 'stdout')!
  try {
    Object.defineProperty(process, 'stdin', { configurable: true, get: () => stdin })
    Object.defineProperty(process, 'stdout', { configurable: true, get: () => stdout })
    const connected = processConsole().terminal(session)
    const text = Buffer.from('远端文件')
    stdin.write(text.subarray(0, 1))
    stdin.end(Buffer.concat([text.subarray(1), Buffer.from([29])]))
    await connected
    expect(received).toBe('远端文件')
    expect(stdin.isRaw).toBe(false)
  } finally {
    Object.defineProperty(process, 'stdin', previousInput)
    Object.defineProperty(process, 'stdout', previousOutput)
    stdin.destroy(); stdout.destroy()
  }
})

it('discards late file results after disconnect, even after reconnecting to the same directory', async () => {
  const f = await fixture()
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<Uint8Array>()
  const desk = new WorkspaceDesk([choice], async () => {
    const world = await f.open()
    return { ...world, fs: { ...world.fs, readBytes: async () => { started.resolve(); return release.promise } } }
  }, { maxFileBytes: 4096, terminalGraceMs: 1000 })
  try {
    const first = await desk.connect('notes')
    const reading = first.read('note.txt')
    await started.promise
    await desk.disconnect()
    const second = await desk.connect('notes')
    release.resolve(Buffer.from('late bytes'))
    await expect(reading).rejects.toThrow('disconnected')
    expect(second.identity.generation).not.toBe(first.identity.generation)
  } finally { release.resolve(Buffer.alloc(0)); await desk.disconnect() }
})

it('releases a canceled opening before an explicit retry can publish a session', async () => {
  const f = await fixture()
  const release = Promise.withResolvers<void>()
  const desk = new WorkspaceDesk([choice], async () => {
    const world = await f.open()
    await release.promise
    return world
  }, { maxFileBytes: 4096, terminalGraceMs: 1000 })
  try {
    const opening = desk.connect('notes')
    const closing = desk.disconnect()
    await expect(desk.connect('notes')).rejects.toThrow('Disconnect')
    release.resolve()
    await expect(opening).rejects.toThrow('disconnected')
    await closing
    expect(f.disposed()).toBe(1)
    expect((await desk.connect('notes')).identity.directory).toBe(root)
  } finally { release.resolve(); await desk.disconnect() }
})
