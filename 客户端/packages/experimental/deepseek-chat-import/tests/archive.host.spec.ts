/** ZIP admission rejects paths and declared/actual sizes before any storage is touched. */
import { expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { openExportArchive } from '../src/archive.ts'

it('reads a selected deflated entry without extracting paths to disk', async () => {
  const archive = await openExportArchive(zipSync({ 'manifest.json': strToU8('{"export_format_version":3}') }), 100, new AbortController().signal)
  expect(new TextDecoder().decode(await archive.read('manifest.json', new AbortController().signal))).toBe('{"export_format_version":3}')
})

it('rejects traversal paths even when they are not selected', async () => {
  await expect(openExportArchive(zipSync({ '../escape': strToU8('bad') }), 100, new AbortController().signal)).rejects.toMatchObject({ reason: 'unreadable-archive' })
})

it('refuses same-length damaged stored data instead of returning it as readable metadata', async () => {
  const bytes = zipSync({ 'manifest.json': strToU8('original') }, { level: 0 })
  const local = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const start = 30 + local.getUint16(26, true) + local.getUint16(28, true)
  bytes[start] = bytes[start]! ^ 1
  const archive = await openExportArchive(bytes, 100, new AbortController().signal)
  await expect(archive.read('manifest.json', new AbortController().signal)).rejects.toMatchObject({ oversized: false })
})

it('refuses an oversized entry before inflation', async () => {
  const archive = await openExportArchive(zipSync({ 'manifest.json': strToU8('x'.repeat(101)) }), 100, new AbortController().signal)
  await expect(archive.read('manifest.json', new AbortController().signal)).rejects.toMatchObject({ oversized: true })
})
