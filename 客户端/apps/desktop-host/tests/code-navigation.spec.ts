import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Lsp, { LspProviderId } from '@deepseek-ai/dsh-lsp'
import { desktopTypeScriptConfig, installDesktopNavigation } from '../src/code-navigation.ts'

it('retains the language service selected by a custom Desktop profile', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(Lsp)
    const custom = { kind: 'locations' as const, locations: [], resolvedWorkspaceUri: 'file:///custom/' }
    const installed = ctx.get('lsp')
    if (!installed) throw new Error('Custom language service did not mount')
    installed.registerProvider({
      id: LspProviderId('custom'), extensionToLanguage: { '.ts': 'typescript' }, query: async () => custom,
    })
    await installDesktopNavigation(ctx, 'unused-runtime', 'unused-node')
    const active = ctx.get('lsp')
    if (!active) throw new Error('Custom language service was removed')
    await expect(active.query({ operation: 'goToDefinition', filePath: 'index.ts', workspaceRoot: process.cwd(),
      position: { line: 0, character: 0 },
    })).resolves.toEqual(custom)
  } finally {
    await ctx.fiber.dispose()
  }
})

it.each([false, true])('launches the bundled semantic TypeScript server using physical files (ASAR: %s)', (archived) => {
  const root = join(process.cwd(), 'resources')
  const runtime = archived ? join(root, 'app.asar', 'dsh') : join(root, 'dsh')
  const physical = archived ? join(root, 'app.asar.unpacked', 'dsh') : runtime
  const node = join(root, 'runtime', 'node.exe')
  const config = desktopTypeScriptConfig(runtime, node).servers.typescript!
  expect(config.command).toBe(node)
  expect(config.args).toEqual([join(physical, 'node_modules', 'typescript-language-server', 'lib', 'cli.mjs'), '--stdio'])
  expect(config.initializationOptions).toEqual({ disableAutomaticTypingAcquisition: true, tsserver: {
    path: join(physical, 'node_modules', 'typescript', 'lib', 'tsserver.js'), useSyntaxServer: 'never',
  } })
  expect(config.extensionToLanguage).toMatchObject({ '.ts': 'typescript', '.tsx': 'typescriptreact', '.mjs': 'javascript', '.jsx': 'javascriptreact' })
})
