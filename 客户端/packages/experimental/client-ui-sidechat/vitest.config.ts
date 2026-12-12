/** Focused source-plane tests for the two optional business plugins. */
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'
import { standardDecoratorPlugin, vitestExecArgv } from '../../../vitest.shared.ts'
export default defineConfig({
  plugins: [tsconfigPaths({ projects: ['./tsconfig.base.json'] }), standardDecoratorPlugin()],
  test: { include: ['packages/experimental/client-ui-sidechat/tests/**/*.spec.{ts,tsx}', 'packages/experimental/timeline/tests/**/*.spec.{ts,tsx}'],
    maxWorkers: 1, fileParallelism: false, testTimeout: 30_000, hookTimeout: 30_000, pool: 'forks', execArgv: vitestExecArgv,
    setupFiles: ['./scripts/test-proxy-environment.ts', './scripts/test-dom-environment.ts'] },
})
