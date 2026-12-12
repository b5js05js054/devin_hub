/** Old preview callers share the new service instead of creating an independent converter queue. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Converter } from '@deepseek-ai/libreoffice-kit'
import { expect, it, vi } from 'vitest'
import OfficeKit from '@deepseek-ai/dsh-office-kit'
import OfficeToPdf, { OfficeSourceKey } from '../src/index.ts'

const engine = vi.hoisted(() => ({ creates: 0 }))
vi.mock('@deepseek-ai/libreoffice-kit', () => ({ createConverter: async (): Promise<Converter> => {
  engine.creates++
  const render: Converter['render'] = async ({ outputPath }) => {
    await writeFile(outputPath, '%PDF-1.7\npreview\n%%EOF\n')
    return { backend: 'native', missingFonts: [] }
  }
  return { backend: 'native', render, convert: render, recalculate: render, dispose: async () => undefined,
    renderImages: async () => { throw new Error('Unexpected render') } }
} }))

it('delegates old preview conversion and generation to the mounted shared provider', async () => {
  const ctx = new Context()
  const root = await mkdtemp(join(tmpdir(), 'dsh-office-compat-'))
  engine.creates = 0
  try {
    const shared = await ctx.plugin(OfficeKit, { outputDirectory: root, maxConcurrentConversions: 1 })
    await ctx.plugin(OfficeToPdf)
    const source = { key: OfficeSourceKey('legacy'), version: 'v1', bytes: 1,
      read: async () => ({ bytes: new Uint8Array([1]), version: 'v1' }) }
    const legacy = await ctx.officeToPdf.convert({ extension: 'docx', priority: 'foreground', source })
    expect(String(legacy.generation)).toBe(String(ctx.officeKit.generation))
    expect(String(ctx.officeToPdf.getGeneration(new AbortController().signal))).toBe(String(ctx.officeKit.generation))
    const modern = await ctx.officeKit.convert({ extension: 'docx', priority: 'foreground', source })
    expect(modern.pdf).toEqual(legacy.pdf)
    expect(engine.creates).toBe(1)
    await shared.dispose()
    const standalone = await ctx.officeToPdf.convert({ extension: 'docx', priority: 'foreground', source })
    expect(standalone.generation).toBe(ctx.officeToPdf.generation)
    expect(String(standalone.generation)).not.toBe(String(legacy.generation))
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})
