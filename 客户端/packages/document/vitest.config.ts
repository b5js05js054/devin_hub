/** Focused source-plane verification for Office packages; no shared configuration is generated. */
import { fileURLToPath } from 'node:url'
import tsconfigPaths from 'vite-tsconfig-paths'
import { defineConfig } from 'vitest/config'
import { standardDecoratorPlugin, vitestExecArgv } from '../../vitest.shared.ts'

export default defineConfig({
  plugins: [tsconfigPaths({ projects: ['./tsconfig.base.json'] }), standardDecoratorPlugin()],
  resolve: { alias: [
    { find: /^@deepseek-ai\/dsh-office-kit\/types$/, replacement: fileURLToPath(new URL('./office-kit/src/types.ts', import.meta.url)) },
    { find: /^@deepseek-ai\/dsh-office-kit$/, replacement: fileURLToPath(new URL('./office-kit/src/index.ts', import.meta.url)) },
    { find: /^@deepseek-ai\/dsh-tool-document$/, replacement: fileURLToPath(new URL('./tool-document/src/index.ts', import.meta.url)) },
    { find: /^@deepseek-ai\/libreoffice-kit$/, replacement: fileURLToPath(new URL('./office-to-pdf/node_modules/@deepseek-ai/libreoffice-kit/lib/index.js', import.meta.url)) },
  ] },
  test: { include: ['packages/document/**/tests/**/*.spec.ts', 'packages/skill/skill-office/tests/**/*.spec.ts'],
    pool: 'forks', maxWorkers: 2, execArgv: vitestExecArgv, testTimeout: 15_000 },
})
