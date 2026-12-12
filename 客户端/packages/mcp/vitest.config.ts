/** Scoped source-plane MCP/connector tests; shared root assembly remains unchanged. */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import tsconfigPaths from 'vite-tsconfig-paths'
import { defineConfig } from 'vitest/config'
import { standardDecoratorPlugin, vitestExecArgv } from '../../vitest.shared.ts'

const mcp = createRequire(new URL('./mcp-client/package.json', import.meta.url))
const source = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const packages: Record<string, string> = {
  'mcp-manager': './mcp-manager', 'mcp-account': './mcp-account',
  'client-ui-connector-account': '../client/ui-connector-account', 'client-ui-connectors': '../experimental/client-ui-connectors',
  'cli-account': '../connector/cli-account', 'upstream-skills': '../connector/upstream-skills',
  feishu: '../connector/feishu', wecom: '../connector/wecom', dingtalk: '../connector/dingtalk',
  'tencent-meeting': '../connector/tencent-meeting', notion: '../connector/notion', 'tencent-docs': '../connector/tencent-docs', linear: '../connector/linear',
}
const aliases = Object.entries(packages).flatMap(([name, path]) => [
  { find: `@deepseek-ai/dsh-${name}/types`, replacement: source(`${path}/src/types.ts`) },
  { find: `@deepseek-ai/dsh-${name}/client`, replacement: source(`${path}/src/client/index.ts`) },
  { find: `@deepseek-ai/dsh-${name}/src`, replacement: source(`${path}/src`) },
  { find: `@deepseek-ai/dsh-${name}`, replacement: source(`${path}/src/index.ts`) },
])
export default defineConfig({
  plugins: [tsconfigPaths({ projects: ['./tsconfig.base.json'] }), standardDecoratorPlugin()],
  resolve: { alias: [
    { find: '@deepseek-ai/dsh-mcp-manager/server', replacement: source('./mcp-manager/src/server-row.ts') },
    { find: '@modelcontextprotocol/core', replacement: createRequire(mcp.resolve('@modelcontextprotocol/client')).resolve('@modelcontextprotocol/core') },
    { find: '@modelcontextprotocol/server/stdio', replacement: mcp.resolve('@modelcontextprotocol/server/stdio') },
    { find: '@modelcontextprotocol/server', replacement: mcp.resolve('@modelcontextprotocol/server') },
    { find: '@modelcontextprotocol/node', replacement: mcp.resolve('@modelcontextprotocol/node') },
    ...aliases,
  ] },
  test: { include: ['packages/mcp/**/tests/**/*.spec.ts', 'packages/connector/**/tests/**/*.spec.ts',
    'packages/connector/tests/**/*.spec.ts', 'packages/client/ui-connector-account/tests/**/*.spec.{ts,tsx}',
    'packages/experimental/client-ui-connectors/tests/**/*.spec.{ts,tsx}'],
    maxWorkers: 1, fileParallelism: false, pool: 'forks', execArgv: vitestExecArgv,
    setupFiles: ['./scripts/test-proxy-environment.ts', './scripts/test-dom-environment.ts'] },
})
