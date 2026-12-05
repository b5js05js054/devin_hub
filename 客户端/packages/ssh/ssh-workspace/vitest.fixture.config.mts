/** Run the transport-independent workspace scenarios on Windows as well as POSIX. */
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'
import { standardDecoratorPlugin, vitestExecArgv } from '../../../vitest.shared.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
export default defineConfig({
  root, plugins: [tsconfigPaths({ projects: [root + '/tsconfig.base.json'] }), standardDecoratorPlugin()],
  test: { execArgv: vitestExecArgv, include: ['packages/ssh/ssh-workspace/tests/*.spec.ts', 'packages/ssh/ssh/tests/startup-behavior.spec.ts'], maxWorkers: 2 },
})
