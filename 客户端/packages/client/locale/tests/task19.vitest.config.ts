/** Local aliases for new, not-yet-installed task-19 packages; never changes root resolution. */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config.ts'

const require = createRequire(new URL('../package.json', import.meta.url))
const aliases = [
  { find: /^react$/, replacement: require.resolve('react') },
  { find: /^react\/jsx-runtime$/, replacement: require.resolve('react/jsx-runtime') },
  { find: /^react\/jsx-dev-runtime$/, replacement: require.resolve('react/jsx-dev-runtime') },
  { find: '@deepseek-ai/dsh-client-ui-responsive/client', replacement: fileURLToPath(new URL('../../ui-responsive/src/client/index.ts', import.meta.url)) },
  { find: '@deepseek-ai/dsh-experimental-client-ui-stats/client', replacement: fileURLToPath(new URL('../../../experimental/client-ui-stats/src/client/index.ts', import.meta.url)) },
]
export default defineConfig({
  ...base,
  test: { ...base.test, projects: base.test?.projects?.map(project => {
    if (typeof project !== 'object' || !('test' in project)) return project
    return { ...project, resolve: { ...project.resolve, alias: [...aliases, ...(Array.isArray(project.resolve?.alias) ? project.resolve.alias : [])] } }
  }) },
})
