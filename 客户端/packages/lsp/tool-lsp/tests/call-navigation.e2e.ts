/** Exercise the registered tool against the stdio provider's real TypeScript server in a fresh project. */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import Lsp from '@deepseek-ai/dsh-lsp'
import * as Stdio from '@deepseek-ai/dsh-lsp-stdio'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as ToolLsp from '@deepseek-ai/dsh-tool-lsp'
import Tools from '@deepseek-ai/dsh-tools'

// The provider owns the exact TypeScript CLI and runtime used in its integration tests.
const resolveServer = createRequire(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-lsp-stdio/package.json')).resolve
const ctx = new Context()
let workspace: string

beforeAll(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'lsp-代码 navigation-')))
  provideWorkingDirectoryFixture(ctx)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  await ctx.plugin(Lsp)
  await ctx.plugin(LocalSubprocess)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  await ctx.plugin(Stdio, { servers: { typescript: {
    command: process.execPath,
    args: [resolveServer('typescript-language-server/lib/cli.mjs'), '--stdio'],
    initializationOptions: { disableAutomaticTypingAcquisition: true, tsserver: { path: resolveServer('typescript/lib/tsserver.js'), useSyntaxServer: 'never' } },
    extensionToLanguage: { '.ts': 'typescript', '.js': 'javascript' },
  } } })
  await ctx.plugin(ToolLsp)
}, 60_000)

afterAll(async () => {
  await ctx.fiber.dispose()
  if (workspace) await rm(workspace, { recursive: true, force: true })
})

it.each(['ts', 'js'] as const)('renders workspace symbols and direct call sites for .%s files', async (extension) => {
  const project = join(workspace, extension)
  const app = `app.${extension}`
  const lib = `lib.${extension}`
  const entry = extension === 'js' ? './lib.js' : './lib'
  await mkdir(project)
  await Promise.all([
    writeFile(join(project, `${extension}config.json`), JSON.stringify({ compilerOptions: { strict: true } })),
    writeFile(join(project, lib), 'export function greet() { return 1 }\n'),
    writeFile(join(project, app), `import { greet } from '${entry}'\nexport function main() {\n  return greet()\n}\n`),
  ])
  const call = (args: { operation: string; file_path: string; query?: string; line?: number; character?: number }) => ctx.tools.execute({
    name: 'lsp', callId: args.operation as never, arguments: args,
    signal: AbortSignal.timeout(60_000), agent: { session: { header: { cwd: project } } } as never,
  })
  const symbols = await call({ operation: 'workspaceSymbol', file_path: app, query: 'greet' })
  expect(symbols.content[0]).toEqual({ type: 'text', text: `Function greet (${lib}:1:1)` })
  const expected = { type: 'text', text: `main (${app}:2:17) → greet (${lib}:1:17), call at ${app}:3:10` }
  const incoming = await call({ operation: 'incomingCalls', file_path: lib, line: 1, character: 17 })
  expect(incoming.content[0]).toEqual(expected)
  const outgoing = await call({ operation: 'outgoingCalls', file_path: app, line: 2, character: 17 })
  expect(outgoing.content[0]).toEqual(expected)
  const unsupported = await call({ operation: 'diagnostics', file_path: app })
  expect(unsupported.error?.info?.code).toBe('LSP_UNSUPPORTED_OPERATION')
}, 120_000)
