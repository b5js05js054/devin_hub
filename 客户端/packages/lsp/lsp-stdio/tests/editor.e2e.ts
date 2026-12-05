/** Keyless editor requests against the installed TypeScript language server in a private workspace. */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import Lsp from '@deepseek-ai/dsh-lsp'
import * as Stdio from '@deepseek-ai/dsh-lsp-stdio'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'

const resolve = createRequire(import.meta.url).resolve
const ctx = new Context()
let root: string
const a = '/*😀*/ export const count = 1\r\n'
const b = "import { count } from './a'\r\nexport const second = count + count\r\n"

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'ide-edit-ts-')))
  await writeFile(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true } }))
  await writeFile(join(root, 'a.ts'), 'export const disk = 0\n')
  await writeFile(join(root, 'b.ts'), 'export {}\n')
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocess)
  await ctx.plugin(Lsp)
  await ctx.plugin(Stdio, { servers: { ts: { command: process.execPath, args: [resolve('typescript-language-server/lib/cli.mjs'), '--stdio'],
    extensionToLanguage: { '.ts': 'typescript' }, initializationOptions: { tsserver: { path: resolve('typescript/lib/tsserver.js'), useSyntaxServer: 'never' } } } } })
})
afterAll(async () => { await ctx.fiber.dispose(); if (root) await rm(root, { recursive: true, force: true }) })

it('renames at a UTF-16 cursor across two different unsaved buffers', async () => {
  expect(ctx.lsp.edit).toBeTypeOf('function')
  const result = await ctx.lsp.edit({ filePath: 'a.ts', workspaceRoot: root,
    documents: [{ path: 'a.ts', text: a, revision: 17 }, { path: 'b.ts', text: b, revision: 23 }],
    operation: { kind: 'rename', position: { line: 0, character: 21 }, newName: 'total' } })
  const files = result.choices[0]?.changes
  expect(files?.map(f => f.uri), JSON.stringify(files)).toContain(pathToFileURL(join(root, 'a.ts')).href)
  expect(files?.find(f => f.uri === pathToFileURL(join(root, 'a.ts')).href)?.edits).toEqual([
    { range: { start: { line: 0, character: 20 }, end: { line: 0, character: 25 } }, newText: 'total' },
  ])
  expect(files?.find(f => f.uri === pathToFileURL(join(root, 'b.ts')).href)?.edits).toHaveLength(3)
}, 60_000)
it('completes an unsaved member after a non-BMP character', async () => {
  const text = '/*😀*/ const palette = { seaGreen: 3 }; palette.se'
  const result = await ctx.lsp.edit({ filePath: 'a.ts', workspaceRoot: root,
    documents: [{ path: 'a.ts', text, revision: 42 }],
    operation: { kind: 'completion', position: { line: 0, character: text.length } } })
  const choice = result.choices.find(item => item.title === 'seaGreen')
  expect(choice?.changes[0]?.edits[0]).toEqual({ range: { start: { line: 0, character: text.length - 2 }, end: { line: 0, character: text.length } }, newText: 'seaGreen' })
}, 60_000)

it('offers a text-only organize-imports action on the unsaved document', async () => {
  const text = "import { z } from './z'\nimport { a } from './a'\nconsole.log(z, a)\n"
  const result = await ctx.lsp.edit({ filePath: 'b.ts', workspaceRoot: root,
    documents: [{ path: 'b.ts', text, revision: 53 }],
    operation: { kind: 'codeActions', range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } } } })
  expect(result.choices.some(item => item.changes.some(file => file.edits.some(edit => edit.newText.includes("from './a'"))))).toBe(true)
}, 60_000)
