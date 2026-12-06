/** Deterministic MCP resources and literal instructions for headless Session snapshots. */

import { fromJsonSchema, McpServer, ResourceTemplate } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'

serveStdio(() => {
  const server = new McpServer(
    { name: 'snapshot-resources', version: '1.0.0' },
    { instructions: 'MCP_RESOURCE_INSTRUCTION: keep {{braces}} literal. Read resources from the catalog server.' },
  )
  if (process.argv.includes('--lookup-tool')) {
    server.registerTool('lookup', {
      description: 'Look up catalog entries by name.',
      inputSchema: fromJsonSchema<{ names: string[]; limit?: number }>({
        type: 'object',
        properties: {
          names: { type: 'array', maxItems: 26, items: { type: 'string', pattern: '^[a-z]+$' } },
          limit: { type: 'integer', minimum: 1, maximum: 26 },
        },
        required: ['names'],
        additionalProperties: false,
      }),
    }, async ({ names, limit }) => ({ content: names.slice(0, limit).map(text => ({ type: 'text', text })) }))
  }
  server.registerResource('memo', 'memo://text', {
    description: 'Deterministic text memo.', mimeType: 'text/plain',
  }, async uri => ({
    contents: [{ uri: uri.href, mimeType: 'text/plain', text: 'MCP resource text with {{braces}} intact.' }],
  }))
  server.registerResource('binary', 'memo://binary', {
    description: 'Binary content for programmatic callers.', mimeType: 'application/octet-stream',
  }, async uri => ({
    contents: [{ uri: uri.href, mimeType: 'application/octet-stream', blob: 'bWNwLXJlc291cmNlLWJpbmFyeQ==' }],
  }))
  server.registerResource('greeting', new ResourceTemplate('memo://greeting/{name}', { list: undefined }), {
    description: 'A greeting for the named reader.', mimeType: 'text/plain',
  }, async (uri, variables) => ({
    contents: [{ uri: uri.href, mimeType: 'text/plain', text: `Hello, ${String(variables.name)}.` }],
  }))
  return server
})
