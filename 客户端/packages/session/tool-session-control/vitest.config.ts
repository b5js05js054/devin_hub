/** Focused source-plane tests; the controller's source subpath is absent from the older root map. */
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'
import { standardDecoratorPlugin, vitestExecArgv } from '../../../vitest.shared.ts'
export default defineConfig({
  plugins: [tsconfigPaths({ projects: ['./tsconfig.base.json'] }), standardDecoratorPlugin()],
  resolve: { alias: { '@deepseek-ai/dsh-api-session-controller/src/list.ts': fileURLToPath(new URL('../../api/session-controller/src/list.ts', import.meta.url)) } },
  test: { include: ['packages/session/tool-session-control/tests/**/*.spec.ts', 'packages/session-query/tool-session-list/tests/**/*.spec.ts'],
    maxWorkers: 1, fileParallelism: false, testTimeout: 30000, hookTimeout: 30000, pool: 'forks', execArgv: vitestExecArgv,
    setupFiles: ['./scripts/test-proxy-environment.ts', './scripts/test-dom-environment.ts'] },
})
