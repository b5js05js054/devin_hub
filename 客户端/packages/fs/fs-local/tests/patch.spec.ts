/** Patch mutations through the real local provider; disk bytes establish outcomes. */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { parsePatch } from '@deepseek-ai/dsh-fs-patch'
import type { PatchHunk } from '@deepseek-ai/dsh-fs-patch'

let dir: string
let ctx: Context
let fs: LocalFileSystem
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-patch-provider-'))
  ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: dir })
  fs = ctx.fs as LocalFileSystem
})
afterEach(async () => { await ctx.fiber.dispose(); await rm(dir, { recursive: true, force: true }) })
function hunks(...body: string[]): PatchHunk[] {
  const [operation] = parsePatch(['*** Begin Patch', '*** Update File: a', ...body, '*** End Patch'].join('\n'))
  if (operation?.kind !== 'update') throw new Error('Expected an update')
  return operation.hunks
}

it('patches all regions atomically while preserving CRLF and UTF-8 BOM', async () => {
  await writeFile(join(dir, 'a'), '\uFEFFfirst\r\nold\r\ntail\r\n')
  const target = await fs.resolve('a')
  const version = (await fs.stat(target))!.version
  const result = await fs.patchText(target, hunks('-first', '+FIRST', '@@', '-old', '+new'), { version })
  expect(result).toMatchObject({ before: 'first\nold\ntail\n', after: 'FIRST\nnew\ntail\n' })
  expect(await readFile(join(dir, 'a'), 'utf8')).toBe('\uFEFFFIRST\r\nnew\r\ntail\r\n')
})

it('leaves every original byte when a later hunk does not match', async () => {
  await writeFile(join(dir, 'a'), 'first\r\nold\r\n')
  await expect(fs.patchText(await fs.resolve('a'), hunks('-first', '+FIRST', '@@', '-missing', '+new')))
    .rejects.toMatchObject({ code: 'FS_PATCH_MISMATCH' })
  expect(await readFile(join(dir, 'a'), 'utf8')).toBe('first\r\nold\r\n')
})

it('serializes concurrent patches using the same observed version', async () => {
  await writeFile(join(dir, 'a'), 'old\n')
  const target = await fs.resolve('a')
  const version = (await fs.stat(target))!.version
  const results = await Promise.allSettled([fs.patchText(target, hunks('-old', '+one'), { version }), fs.patchText(target, hunks('-old', '+two'), { version })])
  expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected'])
  expect(results[1]).toMatchObject({ reason: { code: 'FS_STALE_VERSION' } })
  expect(await readFile(join(dir, 'a'), 'utf8')).toBe('one\n')
})

it('guards deletion and returns the removed text', async () => {
  await writeFile(join(dir, 'a'), 'old\n')
  const target = await fs.resolve('a')
  const version = (await fs.stat(target))!.version
  await writeFile(join(dir, 'a'), 'external\n')
  await expect(fs.deleteFile(target, { version })).rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
  expect(await readFile(join(dir, 'a'), 'utf8')).toBe('external\n')
  expect(await fs.deleteFile(target)).toEqual({ before: 'external\n' })
  await expect(readFile(join(dir, 'a'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('moves patched source bytes without changing line endings', async () => {
  await writeFile(join(dir, 'a'), '\uFEFFold\r\n')
  const source = await fs.resolve('a')
  const destination = await fs.resolve('nested/b')
  const result = await fs.moveFile(source, destination, { hunks: hunks('-old', '+new'), expectedDestination: { kind: 'createIfAbsent' } })
  expect(result).toMatchObject({ sourceDeleted: true, sourceBefore: 'old\n', destination: { after: 'new\n' } })
  expect(await readFile(join(dir, 'nested/b'), 'utf8')).toBe('\uFEFFnew\r\n')
  await expect(readFile(join(dir, 'a'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('reports a published destination and retained source if its removal becomes stale', async () => {
  await writeFile(join(dir, 'a'), 'old\n')
  fs.internals.inspectTemp = async () => { await writeFile(join(dir, 'a'), 'external\n') }
  const result = await fs.moveFile(await fs.resolve('a'), await fs.resolve('b'), { hunks: hunks('-old', '+new') })
  expect(result).toMatchObject({ sourceDeleted: false, sourceFailure: { code: 'FS_STALE_VERSION' } })
  expect(await readFile(join(dir, 'a'), 'utf8')).toBe('external\n')
  expect(await readFile(join(dir, 'b'), 'utf8')).toBe('new\n')
})
