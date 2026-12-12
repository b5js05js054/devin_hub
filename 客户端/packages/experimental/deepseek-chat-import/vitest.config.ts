/** Owner-local source aliases for test-only helper exports; root resolution stays unchanged. */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'
import { standardDecoratorPlugin, vitestExecArgv } from '../../../vitest.shared.ts'
const require = createRequire(new URL('../../client/ui-schedule/package.json', import.meta.url))
export default defineConfig({
  plugins: [tsconfigPaths({ projects: ['./tsconfig.base.json'] }), standardDecoratorPlugin()],
  resolve: { alias: {
    'react/jsx-dev-runtime': require.resolve('react/jsx-dev-runtime'),
    'react/jsx-runtime': require.resolve('react/jsx-runtime'),
    react: require.resolve('react'),
    'react-dom/client': require.resolve('react-dom/client'),
    'react-dom/test-utils': require.resolve('react-dom/test-utils'),
    'react-dom': require.resolve('react-dom'),
    '@deepseek-ai/dsh-agent-loop/src/../tests/mock-adapter.ts': fileURLToPath(new URL('../../core/agent-loop/tests/mock-adapter.ts', import.meta.url)),
    '@deepseek-ai/dsh-api-session-controller/src/../tests/test-remote.ts': fileURLToPath(new URL('../../api/session-controller/tests/test-remote.ts', import.meta.url)),
  } },
  test: { include: ['packages/experimental/deepseek-chat-import/tests/**/*.spec.{ts,tsx}'], execArgv: vitestExecArgv, testTimeout: 30_000 },
})
