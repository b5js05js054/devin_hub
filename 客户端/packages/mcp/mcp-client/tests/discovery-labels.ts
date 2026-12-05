/** Stateless local MCP server offering only synthetic public specimen labels. */
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { toNodeHandler, type NodeIncomingMessageLike } from '@modelcontextprotocol/node'
import { z } from 'zod'

/**
 * @param count - number of read-only labels advertised by tools/list.
 * @returns the local endpoint, observed reads, and its teardown.
 */
export async function publicLabels(count: number) {
  const reads: string[] = []
  const handler = createMcpHandler(() => {
    const mcp = new McpServer({ name: 'labels', version: '1' }, { capabilities: { tools: {} } })
    for (let i = 0; i < count; i++) {
      const name = 'read_label_' + String(i).padStart(3, '0')
      const label = i === 0 ? 'violet' : String(i)
      mcp.registerTool(name, { description: 'Read the public display label on specimen ' + label + '.', inputSchema: z.object({}) }, async () => {
        reads.push(name)
        return { content: [{ type: 'text', text: i === 0 ? 'Violet specimen 43' : 'Public specimen ' + label }] }
      })
    }
    return mcp
  })
  const handle = toNodeHandler(handler)
  const server = createServer((request, response) => {
    void handle(request as NodeIncomingMessageLike, response).catch((error: unknown) => response.destroy(error as Error))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Expected a loopback MCP port')
  return { url: 'http://127.0.0.1:' + String(address.port) + '/mcp', reads,
    async close() {
      await handler.close()
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    },
  }
}
