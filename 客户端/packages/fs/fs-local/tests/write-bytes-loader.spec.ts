/** Exact binary mutations and sandbox refusals through a real file Loader composition. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import SandboxedFileSystem from '@deepseek-ai/dsh-fs-sandbox'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Projections from '@deepseek-ai/dsh-session-projection'
import { expect, it, onTestFinished } from 'vitest'

async function fixture(sandbox = false) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-write-bytes-'))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() }
    finally { await rm(root, { recursive: true, force: true }) }
  })
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, local: LocalFileSystem, sandbox: SandboxedFileSystem, policy: SandboxPolicy, projections: Projections })
  const path = join(root, 'cordis.yml')
  await writeFile(path, JSON.stringify(sandbox ? [
    { name: 'cordis:projections' },
    { name: 'cordis:policy', config: { mode: 'read-only', workspaceRoot: root } },
    { id: 'provider', name: 'cordis:sandbox', config: { cwd: root } },
  ] : [{ id: 'provider', name: 'cordis:local', config: { cwd: root } }]))
  const include = await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await ctx.loader.await()
  await ctx.loader.resolve(include).fiber?.await()
  expect(ctx.get('fs')).toBeDefined()
  return { root, ctx, fs: ctx.fs }
}

it('writes every byte without UTF-8 decoding, BOM retention, or line-ending conversion', async () => {
  const { root, fs } = await fixture()
  const target = await fs.resolve('file.bin')
  const bytes = Uint8Array.from([0, 255, 254, 13, 10, 239, 187, 191, 128])
  const result = await fs.writeBytes(target, bytes, { kind: 'createIfAbsent' })
  expect(new Uint8Array(await readFile(join(root, 'file.bin')))).toEqual(bytes)
  expect(result).toEqual({ operation: 'create', version: (await fs.stat(target))!.version })
})

it('keeps a stale destination and serializes binary writes against the observed version', async () => {
  const { root, fs } = await fixture()
  const target = await fs.resolve('file.bin')
  await fs.writeBytes(target, Uint8Array.of(1, 0, 255))
  const version = (await fs.stat(target))!.version
  const results = await Promise.allSettled([
    fs.writeBytes(target, Uint8Array.of(2), { kind: 'replaceIfVersion', version }),
    fs.writeBytes(target, Uint8Array.of(3), { kind: 'replaceIfVersion', version }),
  ])
  expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected'])
  expect(results[1]).toMatchObject({ reason: { code: 'FS_STALE_VERSION' } })
  expect(new Uint8Array(await readFile(join(root, 'file.bin')))).toEqual(Uint8Array.of(2))
  await expect(fs.writeBytes(target, Uint8Array.of(4), { kind: 'createIfAbsent' })).rejects.toMatchObject({ code: 'FS_NOT_OBSERVED' })
})

it('captures queued input bytes and does not create a file for cancelled input', async () => {
  const { root, fs } = await fixture()
  const bytes = Uint8Array.of(0, 255, 42)
  const writing = fs.writeBytes(await fs.resolve('captured.bin'), bytes)
  bytes.fill(7)
  await writing
  expect(new Uint8Array(await readFile(join(root, 'captured.bin')))).toEqual(Uint8Array.of(0, 255, 42))
  await expect(fs.writeBytes(await fs.resolve('cancelled.bin'), bytes, undefined, AbortSignal.abort())).rejects.toMatchObject({ code: 'FS_ABORTED' })
  await expect(readFile(join(root, 'cancelled.bin'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('enforces the same sandbox policy for direct binary callers before any publication', async () => {
  const { root, fs } = await fixture(true)
  const target = await fs.resolve('denied.bin')
  await expect(fs.writeBytes(target, Uint8Array.of(0, 255))).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
  await expect(readFile(join(root, 'denied.bin'))).rejects.toMatchObject({ code: 'ENOENT' })
  await fs.writeBytes(target, Uint8Array.of(0, 255), undefined, undefined, { mode: 'workspace-write', workspaceRoot: root })
  expect(new Uint8Array(await readFile(join(root, 'denied.bin')))).toEqual(Uint8Array.of(0, 255))
})
