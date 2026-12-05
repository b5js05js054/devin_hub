/** IDE edit conflicts run against a private real filesystem and the shipped Session file service. */
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import Lsp, { LspProviderId, type LspEditRequest, type LspEditResult } from '@deepseek-ai/dsh-lsp'
import { openHost, signal } from './host.ts'

const range = { start: { line: 0, character: 2 }, end: { line: 0, character: 3 } }
const release: (() => Promise<void>)[] = []
afterEach(async () => { for (const stop of release.splice(0)) await stop() })
async function fixture(provider: (req: LspEditRequest, a: string, b: string) => Promise<LspEditResult>) {
  const h = await openHost()
  release.push(h.dispose)
  const a = join(h.workspace, 'a.ts'), b = join(h.workspace, 'b.ts')
  await writeFile(a, '😀D\r\n'); await writeFile(b, '😀B\r\n')
  const version = (await h.ctx.workspaceFiles.stat(h.scope, a, signal())).version
  await h.ctx.plugin(Lsp)
  h.ctx.lsp.registerProvider({ id: LspProviderId('edit-test'), extensionToLanguage: { '.ts': 'typescript' },
    async query() { return { kind: 'diagnostics', diagnostics: [] } }, edit: req => provider(req, a, b) })
  const edit = () => h.ctx.ideLanguage.edit(h.scope, { path: a, documents: [{ path: a, text: '😀A\r\n', version, revision: 9 }],
    operation: { kind: 'rename', newName: 'Z', position: range.start } }, signal())
  return { ...h, a, b, edit }
}
function choice(request: LspEditRequest, ...paths: string[]): LspEditResult {
  return { choices: [{ title: 'Z', changes: paths.map(path => ({ uri: pathToFileURL(path).href, version: request.documents.find(doc => doc.path === path)?.revision ?? null,
    edits: [{ range, newText: 'Z' }] })) }], incomplete: false }
}
it('pins a closed file before querying its edits, keeping both originals on disk', async () => {
  const snapshots: string[][] = []
  const h = await fixture(async (req, a, b) => { snapshots.push(req.documents.map(doc => doc.text)); return choice(req, a, b) })
  const plan = await h.edit()
  expect(snapshots).toEqual([['😀A\r\n'], ['😀A\r\n', '😀B\r\n']])
  expect(plan.documents.map(doc => [doc.text, doc.revision])).toEqual([['😀A\r\n', 9], ['😀B\r\n', null]])
  expect(plan.choices[0]?.files.map(f => f.edits[0])).toEqual([1, 2].map(() => ({ start: 2, end: 3, newText: 'Z', range })))
  expect(await readFile(h.a, 'utf8')).toBe('😀D\r\n')
  expect(await readFile(h.b, 'utf8')).toBe('😀B\r\n')
})
it('rejects all candidates when the closed target changes during the pinned query', async () => {
  const h = await fixture(async (req, a, b) => { if (req.documents.length === 2) await writeFile(b, 'external edit'); return choice(req, a, b) })
  await expect(h.edit()).rejects.toMatchObject({ code: 'ide-language/conflict' })
  expect(await readFile(h.a, 'utf8')).toBe('😀D\r\n')
})
it('refuses a server range splitting a surrogate pair', async () => {
  const h = await fixture(async (_req, a) => ({ choices: [{ title: 'Z', changes: [{ uri: pathToFileURL(a).href, version: 9,
    edits: [{ range: { start: { line: 0, character: 1 }, end: range.end }, newText: 'Z' }] }] }], incomplete: false }))
  await expect(h.edit()).rejects.toMatchObject({ code: 'ide-language/conflict' })
})
it('rejects an edit from a provider that could not synchronize its target on the second request', async () => {
  const h = await fixture(async (req, a, b) => {
    const result = choice(req, a, b)
    return { ...result, choices: result.choices.map(item => ({ ...item, changes: item.changes.map((file, index) => index === 1 ? { ...file, version: null } : file) })) }
  })
  await expect(h.edit()).rejects.toMatchObject({ code: 'ide-language/conflict' })
  expect(await readFile(h.b, 'utf8')).toBe('😀B\r\n')
})
