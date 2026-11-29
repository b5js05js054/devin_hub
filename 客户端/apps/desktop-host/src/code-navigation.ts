/** JavaScript and TypeScript navigation using the Desktop installation's Node and language server. */
import { basename, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import Lsp from '@deepseek-ai/dsh-lsp'
import * as stdioLsp from '@deepseek-ai/dsh-lsp-stdio'
import { runtimeArchivePath } from './office-engine.ts'

/**
 * Configure a semantic server that can start independently of Electron and the user's PATH.
 * @param runtimeDir - Materialized dsh directory, optionally inside the application's ASAR.
 * @param node - Physical Node executable in the Desktop primary runtime.
 * @returns The stdio provider configuration for supported JavaScript and TypeScript documents.
 */
export function desktopTypeScriptConfig(runtimeDir: string, node: string): stdioLsp.Config {
  const archive = runtimeArchivePath(runtimeDir)
  const physical = archive === undefined ? runtimeDir : join(`${archive}.unpacked`, basename(runtimeDir))
  const modules = join(physical, 'node_modules')
  return { servers: { typescript: {
    command: node,
    args: [join(modules, 'typescript-language-server', 'lib', 'cli.mjs'), '--stdio'],
    extensionToLanguage: {
      '.js': 'javascript', '.cjs': 'javascript', '.mjs': 'javascript', '.jsx': 'javascriptreact',
      '.ts': 'typescript', '.cts': 'typescript', '.mts': 'typescript', '.tsx': 'typescriptreact',
    },
    initializationOptions: {
      disableAutomaticTypingAcquisition: true,
      tsserver: { path: join(modules, 'typescript', 'lib', 'tsserver.js'), useSyntaxServer: 'never' },
    },
  } } }
}

/**
 * Install bundled navigation when the active Desktop profile delegates language services to the app.
 * @param ctx - Booted Desktop profile, including user-selected providers.
 * @param runtimeDir - Prepared or ASAR-contained application dependency directory.
 * @param node - Standalone Node executable shipped with this Desktop installation.
 */
export async function installDesktopNavigation(ctx: Context, runtimeDir: string, node: string): Promise<void> {
  if (ctx.get('lsp')) return
  await ctx.plugin(Lsp)
  await ctx.plugin(stdioLsp, desktopTypeScriptConfig(runtimeDir, node))
}
