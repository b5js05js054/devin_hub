import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Lsp, { LspProviderId } from '@deepseek-ai/dsh-lsp'
import { openHost, signal } from './harness.host.ts'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose() })
const range = { start: { line: 0, character: 2 }, end: { line: 0, character: 4 } }

describe('IDE saved-file language Host', () => {
  it('reports unavailable explicitly instead of claiming an empty successful result', async () => {
    const h = await openHost()
    cleanup.push(h.dispose)
    await writeFile(join(h.workspace, 'a.ts'), 'const 🐈 = 1\n')
    expect(h.ctx.get('ideLanguage')).toBeDefined()
    await expect(h.ctx.ideLanguage.definition(h.scope, 'a.ts', { line: 0, character: 2 }, signal()))
      .rejects.toMatchObject({ code: 'ide-language/unavailable', details: { sourceCode: 'LSP_UNAVAILABLE' } })
  }, 30_000)

  it('uses the real extension registry and keeps zero-based UTF16 positions and diagnostic identity', async () => {
    const h = await openHost()
    cleanup.push(h.dispose)
    await writeFile(join(h.workspace, 'a.ts'), 'const 🐈 = 1\n')
    await h.ctx.plugin(Lsp)
    const calls: string[] = []
    h.ctx.lsp.registerProvider({
      id: LspProviderId('ide-fixture'), extensionToLanguage: { '.ts': 'typescript' },
      async query(request, incomingSignal) {
        expect(request.workspaceRoot).toBe(h.workspace)
        expect(request.filePath).toBe(join(h.workspace, 'a.ts'))
        expect(incomingSignal).toBeInstanceOf(AbortSignal)
        expect(request.languageId).toBe('typescript')
        calls.push(request.operation)
        if (request.operation === 'diagnostics') return { kind: 'diagnostics', diagnostics: [{ range, severity: 'error', message: 'saved diagnostic', source: 'fixture', code: 'E42' }] }
        expect(request.position).toEqual({ line: 0, character: 8 })
        return { kind: 'locations', locations: [{ uri: pathToFileURL(join(h.workspace, 'a.ts')).href, range }], resolvedWorkspaceUri: pathToFileURL(h.workspace).href }
      },
    })
    const expected = { locations: [{ absolutePath: join(h.workspace, 'a.ts'), range }], truncated: false }
    expect(await h.ctx.ideLanguage.definition(h.scope, 'a.ts', { line: 0, character: 8 }, signal())).toEqual(expected)
    expect(await h.ctx.ideLanguage.references(h.scope, 'a.ts', { line: 0, character: 8 }, signal())).toEqual(expected)
    expect(await h.ctx.ideLanguage.diagnostics(h.scope, 'a.ts', signal())).toEqual({ diagnostics: [{ range, severity: 'error', message: 'saved diagnostic', source: 'fixture', code: 'E42' }], truncated: false })
    expect(calls).toEqual(['goToDefinition', 'findReferences', 'diagnostics'])
  }, 30_000)

  it('omits external and non-file URIs, bounds items and bytes, and does not hide provider errors', async () => {
    const h = await openHost({ languageMaxResults: 1, languageMaxResultBytes: 512 })
    cleanup.push(h.dispose)
    await writeFile(join(h.workspace, 'a.ts'), 'const a = 1\n')
    await h.ctx.plugin(Lsp)
    const dispose = h.ctx.lsp.registerProvider({
      id: LspProviderId('locations'), extensionToLanguage: { '.ts': 'typescript' },
      async query() { return { kind: 'locations', locations: [
        { uri: pathToFileURL(join(h.root, 'outside-secret.ts')).href, range },
        { uri: 'https://example.invalid/private.ts', range },
        { uri: pathToFileURL(join(h.workspace, 'a.ts')).href, range },
        { uri: pathToFileURL(join(h.workspace, 'a.ts')).href, range },
      ], resolvedWorkspaceUri: pathToFileURL(h.workspace).href } },
    })
    const result = await h.ctx.ideLanguage.definition(h.scope, 'a.ts', { line: 0, character: 1 }, signal())
    expect(result).toEqual({ locations: [{ absolutePath: join(h.workspace, 'a.ts'), range }], truncated: true })
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(512)
    dispose()
    await expect(h.ctx.ideLanguage.definition(h.scope, 'a.ts', { line: 0, character: 1 }, signal())).rejects.toMatchObject({ code: 'ide-language/unavailable' })
    h.ctx.lsp.registerProvider({ id: LspProviderId('failing'), extensionToLanguage: { '.ts': 'typescript' },
      async query() { throw Object.assign(new Error('private provider details'), { code: 'LSP_UNSUPPORTED_OPERATION' }) } })
    await expect(h.ctx.ideLanguage.definition(h.scope, 'a.ts', { line: 0, character: 1 }, signal())).rejects.toMatchObject({ code: 'ide-language/failed', details: { sourceCode: 'LSP_UNSUPPORTED_OPERATION' } })
  }, 30_000)

  it('counts the complete false truncation flag at exact multibyte diagnostic limits', async () => {
    const diagnostic = { range, severity: 'warning' as const, message: '诊断🐈', source: 'fixture' }
    const expected = { diagnostics: [diagnostic], truncated: false }
    const limit = Buffer.byteLength(JSON.stringify(expected)) - 1
    const h = await openHost({ languageMaxResultBytes: limit })
    cleanup.push(h.dispose)
    await writeFile(join(h.workspace, 'a.ts'), 'const a = 1\n')
    await h.ctx.plugin(Lsp)
    h.ctx.lsp.registerProvider({ id: LspProviderId('byte-limit'), extensionToLanguage: { '.ts': 'typescript' },
      async query() { return { kind: 'diagnostics', diagnostics: [diagnostic] } } })
    const result = await h.ctx.ideLanguage.diagnostics(h.scope, 'a.ts', signal())
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(limit)
    expect(result).toEqual({ diagnostics: [], truncated: true })
  }, 30_000)

  it('validates saved paths and coordinates before provider execution and joins cancellation on disposal', async () => {
    const h = await openHost()
    cleanup.push(h.dispose)
    await writeFile(join(h.workspace, 'a.ts'), 'const a = 1\n')
    await h.ctx.plugin(Lsp)
    const entered = Promise.withResolvers<void>()
    const ended = Promise.withResolvers<void>()
    const query = vi.fn(async (_request, incomingSignal?: AbortSignal): Promise<never> => {
      entered.resolve()
      try { await new Promise<never>((_resolve, reject) => { incomingSignal?.addEventListener('abort', () => { reject(incomingSignal.reason) }, { once: true }) }); throw new Error('unreachable') }
      finally { ended.resolve() }
    })
    h.ctx.lsp.registerProvider({ id: LspProviderId('pending'), extensionToLanguage: { '.ts': 'typescript' }, query })
    await expect(h.ctx.ideLanguage.definition(h.scope, 'a.ts', { line: -1, character: 0 }, signal())).rejects.toMatchObject({ code: 'gateway/bad-request' })
    await expect(h.ctx.ideLanguage.definition(h.scope, 'unsaved.ts', { line: 0, character: 0 }, signal())).rejects.toMatchObject({ code: 'ide-host/not-found' })
    await expect(h.ctx.ideLanguage.definition(h.scope, '../outside.ts', { line: 0, character: 0 }, signal())).rejects.toMatchObject({ code: 'ide-host/outside-workspace' })
    expect(query).not.toHaveBeenCalled()
    const pending = h.ctx.ideLanguage.definition(h.scope, 'a.ts', { line: 0, character: 0 }, signal())
    const cancelled = expect(pending).rejects.toMatchObject({ code: 'gateway/cancelled' })
    await entered.promise
    await h.fiber.dispose()
    await ended.promise
    await cancelled
    expect(h.ctx.get('ideLanguage')).toBeUndefined()
    expect(h.ctx.get('ideGit')).toBeUndefined()
  }, 30_000)
})
