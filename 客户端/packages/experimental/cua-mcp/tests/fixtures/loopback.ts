/** Test-only TCP loopback carrying the SDK's actual stdio framing. */
import { createServer, Socket } from 'node:net'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { Client, ReadBuffer, serializeMessage, type JSONRPCMessage, type Transport } from '@modelcontextprotocol/client'

/** Connect one SDK client/server pair over OS-assigned localhost sockets. */
export async function loopback(connect: (transport: StdioServerTransport) => Promise<void>) {
  const accepted = Promise.withResolvers<Socket>()
  const listener = createServer(socket => accepted.resolve(socket))
  await new Promise<void>((resolve, reject) => { listener.once('error', reject); listener.listen(0, '127.0.0.1', resolve) })
  const address = listener.address()
  if (address === null || typeof address === 'string') throw new Error('Loopback has no port')
  const outgoing = new Socket()
  const ready = new Promise<void>((resolve, reject) => { outgoing.once('connect', resolve).once('error', reject) })
  outgoing.connect(address.port, '127.0.0.1')
  await ready
  const incoming = await accepted.promise
  const buffer = new ReadBuffer()
  const transport: Transport = {
    async start() {
      outgoing.on('data', (chunk: Buffer) => {
        try {
          buffer.append(chunk)
          let message: JSONRPCMessage | null
          while ((message = buffer.readMessage()) !== null) transport.onmessage?.(message)
        } catch (error) { transport.onerror?.(error instanceof Error ? error : new Error(String(error))) }
      })
      outgoing.on('error', error => transport.onerror?.(error))
      outgoing.on('close', () => transport.onclose?.())
    },
    async send(message) { await new Promise<void>((resolve, reject) => outgoing.write(serializeMessage(message), error => error ? reject(error) : resolve())) },
    async close() { outgoing.destroy() },
  }
  const serverTransport = new StdioServerTransport(incoming, incoming)
  const client = new Client({ name: 'cua-loopback', version: '1' }, { capabilities: {} })
  try {
    await connect(serverTransport)
    await client.connect(transport)
  } catch (error) {
    outgoing.destroy(); incoming.destroy(); await new Promise<void>(resolve => listener.close(() => resolve())); throw error
  }
  return { client, async close() {
    try { await client.close(); await serverTransport.close() } finally {
      outgoing.destroy(); incoming.destroy(); await new Promise<void>(resolve => listener.close(() => resolve()))
    }
  } }
}
