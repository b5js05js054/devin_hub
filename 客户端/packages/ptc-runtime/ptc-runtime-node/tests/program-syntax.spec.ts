import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import { mountRuntime } from './setup.ts'

it.each(['per-call', 'persistent-in-memory'] as const)('guides a rejected nested HTML template write in %s mode', async (executionMode) => {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-template-write-'))
  onTestFinished(() => rm(cwd, { recursive: true, force: true }))
  const { runtime } = await mountRuntime(new Context(), { executionMode }, { workspaceRoot: cwd })
  const writes: unknown[] = []
  const run = (program: string) => runtime.run(runtime.resolve({ program, bindings: [{ global: 'tools', functions: {
    write: async (args) => { writes.push(args); return null },
  } }] }))
  const html = [
    '<!DOCTYPE html><script>',
    'dom.pedal.setAttribute("transform", `translate(${px.toFixed(2)}, ${py.toFixed(2)})`);',
    '</script>',
  ].join('\n')
  const rejected = await run([
    'const fs = await import("node:fs/promises");',
    'console.log("started"); await fs.writeFile("started.txt", "x");',
    'const page = `' + html + '`;',
    'await fs.writeFile("page.html", page, "utf8");',
  ].join('\n'))
  expect(rejected.logs).toEqual([])
  expect(await readdir(cwd)).toEqual([])
  expect(rejected.error).toEqual({
    kind: 'exception',
    message: 'SyntaxError: Expression expected (the program was not executed). A backtick in the file body may have closed the outer template literal. Pass the body to the write call as a double-quoted JSON string literal, escaping quotes, backslashes and newlines.',
  })

  const retry = await run('await tools.write({file_path: "page.html", content: ' + JSON.stringify(html) + '})')
  expect(retry.error).toBeUndefined()
  expect(writes).toEqual([{ file_path: 'page.html', content: html }])
})

it.each([
  ['a valid template interpolation', '<script>${[1].map(n => `const n = ${n};`).join("")}</script>'],
  ['two separate templates', '<p>answer ='],
])('preserves Expression expected for a separate error after %s', async (_case, html) => {
  const { runtime } = await mountRuntime(new Context())
  const program = [
    'const page = `' + html + '`;',
    'await tools.write({file_path: "page.html", content: page});',
    'const footer = `</p>`;',
    'const broken = ;',
  ].join('\n')
  const result = await runtime.run(runtime.resolve({ program, bindings: [] }))
  expect(result.error).toEqual({ kind: 'exception', message: 'SyntaxError: Expression expected (the program was not executed)' })
})
