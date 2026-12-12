/** Windows-capable host request tests without starting a POSIX Python worker. */
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'
import { standardDecoratorPlugin, vitestExecArgv } from '../../../vitest.shared.ts'

export default defineConfig({
  plugins: [tsconfigPaths({ projects: ['./tsconfig.base.json'] }), standardDecoratorPlugin()],
  test: {
    include: ['packages/experimental/ptc-runtime-python/tests/discard-completion.spec.ts'],
    execArgv: vitestExecArgv,
  },
})
