import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import Lsp from '@deepseek-ai/dsh-lsp'
import * as Stdio from '@deepseek-ai/dsh-lsp-stdio'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { WorkspaceDesk } from '../src/workspace.ts'

it('runs a real fixture PTY and framed language server in the directory whose text and page the user opens', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'dsh-real-workspace-')))
  const life = new AbortController()
  const requests: string[] = []
  let mode: 'ok' | 'redirect' | 'pending' = 'ok'
  const pending = Promise.withResolvers<void>()
  const closed = Promise.withResolvers<void>()
  const page = createServer((request, response) => {
    requests.push(request.url!)
    if (mode === 'pending') { response.once('close', () => closed.resolve()); pending.resolve(); return }
    if (mode === 'redirect') response.writeHead(302, { Location: '/other' }).end()
    else response.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>Local development server</h1>')
  })
  page.listen(0, '127.0.0.1'); await once(page, 'listening')
  const bound = page.address()
  if (!bound || typeof bound === 'string') throw new Error('Fixture listener unavailable')
  const config = { preview: { port: bound.port, timeoutMs: 3000 }, id: 'notes', label: 'Notes', ssh: { host: 'isolated-fixture', workspace: '/authorized/notes', helper: '/fake/helper', helperHash: 'a'.repeat(64), launch: { kind: 'executable' as const } },
    language: { servers: { fixture: { command: process.execPath, args: [fileURLToPath(new URL('./fixtures/notes-server.mjs', import.meta.url))], extensionToLanguage: { '.txt': 'plaintext' } } } } }
  const ctx = new Context()
  const desk = new WorkspaceDesk([config], async () => {
    await ctx.plugin(LocalFileSystem, { cwd: dir })
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(Lsp)
    await ctx.plugin(Stdio, config.language)
    return { root: dir, signal: life.signal, fs: ctx.fs, lsp: ctx.lsp, close: () => ctx.fiber.dispose(), subprocess: {
      resolveExecutable: (command, env, signal) => ctx.subprocess.resolveExecutable(process.platform === 'win32' && command === 'curl' ? join(process.env.SystemRoot!, 'System32', 'curl.exe') : command, env, signal),
      spawn: spec => { expect(spec.cwd).toBe(dir); return ctx.subprocess.spawn(spec) },
      terminalEnvironment: async () => ({ platform: 'posix', defaultShell: '/fixture/notes-pty' }),
      spawnTerminal: async spec => {
        expect(spec.argv).toEqual(['/fixture/notes-pty'])
        return ctx.subprocess.spawnTerminal({ ...spec, argv: [process.execPath, fileURLToPath(new URL('./fixtures/notes-pty.mjs', import.meta.url))] })
      },
    } }
  }, { maxFileBytes: 4096, terminalGraceMs: 1000 })
  try {
    await writeFile(join(dir, 'note.txt'), 'Shared workspace text')
    await writeFile(join(dir, 'index.html'), '<p>Same workspace page</p>')
    const session = await desk.connect('notes')
    const doc = await session.read('note.txt'); await doc.save('Changed workspace text')
    const result = await session.symbols('note.txt')
    expect(result.kind).toBe('symbols')
    if (result.kind !== 'symbols') throw new Error('Missing fixture outline')
    expect(result.symbols[0]?.name).toBe('Changed workspace text')
    expect(JSON.parse(result.symbols[0]!.detail!)).toEqual({ cwd: dir, workspace: pathToFileURL(dir).href, document: pathToFileURL(join(dir, 'note.txt')).href })
    const term = await session.terminal(160, 24); let log = ''
    term.output.on('data', chunk => { log += String(chunk) })
    await expect.poll(() => log, { timeout: 5000 }).toContain('Fixture ready')
    await term.write('pwd\r')
    await expect.poll(() => log, { timeout: 5000 }).toContain('WORKSPACE=' + dir)
    const url = await session.preview('index.html')
    expect(await (await fetch(url)).text()).toContain('Same workspace page')
    expect(requests).toEqual([])
    const live = await session.preview()
    const projected = await fetch(live)
    expect(projected.status).toBe(200); expect(await projected.text()).toContain('Local development server')
    expect((await fetch(url)).status).toBe(404)
    mode = 'redirect'
    expect((await fetch(live)).status).toBe(410); expect(requests.every(path => path === '/')).toBe(true)
    mode = 'pending'
    const refreshing = fetch(live).then(response => response.status, () => 0)
    await pending.promise
    life.abort(); await desk.disconnect()
    await closed.promise
    expect([0, 410]).toContain(await refreshing)
    await term.done
    await expect(term.write('pwd\r')).rejects.toThrow()
    await expect(fetch(live)).rejects.toThrow()
    await expect(fetch(url)).rejects.toThrow()
  } finally { page.closeAllConnections(); await new Promise<void>(resolve => page.close(() => resolve())); await desk.disconnect(); await ctx.fiber.dispose(); await rm(dir, { recursive: true, force: true }) }
}, 25_000)
