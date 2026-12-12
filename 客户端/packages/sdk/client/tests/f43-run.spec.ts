import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { createProcessDeepSeekHarness } from '../src/api.ts'

it('runs native commands and prompts with root output and scoped tree notifications', async () => {
  const expected = JSON.parse(await readFile(new URL('./expected/f43-run.json', import.meta.url), 'utf8')) as {
    input: string; finalResponse: string; finishReason: string; eventTypes: string[]; treeSessionIds: string[]
  }[]
  const harness = createProcessDeepSeekHarness({
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/f43-peer.mjs', import.meta.url))],
    environment: () => ({ ...process.env }), description: 'F43 protocol peer', initializeTimeoutMs: 5000, requestTimeoutMs: 5000,
  })
  try {
    for (const item of expected) {
      const notifications: string[] = []
      const result = await harness.run(item.input, { sessionId: 'main', onNotification: n => { notifications.push(n.method) } })
      expect(result).toMatchObject({ sessionId: 'main', finalResponse: item.finalResponse, finishReason: item.finishReason })
      expect(result.events.map(event => event.type)).toEqual(item.eventTypes)
      expect([...new Set(result.notifications.flatMap(n => typeof n.params.sessionId === 'string' ? [n.params.sessionId] : []))].sort())
        .toEqual(item.treeSessionIds)
      expect(notifications).toEqual(result.notifications.map(n => n.method))
    }
  } finally {
    await harness.close()
  }
})
