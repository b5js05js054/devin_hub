/** Scoped watch avoids editor-owned atomic-write temporary directories. */
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'
import { standardDecoratorPlugin, vitestExecArgv } from '../../../../vitest.shared.ts'
export default defineConfig({
  plugins: [tsconfigPaths({ projects: ['./tsconfig.base.json'] }), standardDecoratorPlugin()],
  server: { watch: { ignored: ['**/*.tmpdir/**', '**/*~*', '**/*.TMP', '**/*.tmp', '**/lib/**'] } },
  test: { pool: 'forks', maxWorkers: 1, execArgv: vitestExecArgv,
    setupFiles: ['./scripts/test-proxy-environment.ts', './scripts/test-dom-environment.ts'],
    include: ['packages/boot/plugin-manager/tests/bundle-detail.spec.ts',
      'packages/client/ui-plugin-manager/tests/detail.client.spec.tsx',
      'packages/client/ui-plugin-manager/tests/configuration.client.spec.tsx',
      'packages/client/ui-action-cards/tests/*.spec.ts',
      'packages/client/ui-action-cards/tests/*.spec.tsx',
      'packages/client/ui-plugin-recommendations/tests/*.spec.ts',
      'packages/client/ui-creation-recommendations/tests/*.spec.ts',
      'packages/client/ui-entry-customization/tests/*.spec.tsx',
      'packages/client/ui-account-notifications/tests/*.spec.ts',
      'packages/client/ui-account-notifications/tests/*.spec.tsx'],
  },
})
