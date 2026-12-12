/** Host-independent protocol tests; no SSH process or POSIX filesystem is started. */
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'
import { standardDecoratorPlugin, vitestExecArgv } from '../../../vitest.shared.ts'

export default defineConfig({
  plugins: [tsconfigPaths({ projects: ['./tsconfig.base.json'] }), standardDecoratorPlugin()],
  test: {
    execArgv: vitestExecArgv, pool: 'forks', maxWorkers: 1,
    include: ['packages/ssh/fs-ssh/tests/provider.spec.ts'],
  },
})
