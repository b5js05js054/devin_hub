/** Export conversion must keep visible content and remain resumable by the current Session implementation. */
import { expect, it } from 'vitest'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { convertConversation } from '../src/conversation.ts'

it('retains title, question, reasoning, search cards and answer as a valid Session seed', () => {
  let id = 0
  const result = convertConversation({ id: 'chat', title: ' Export title ', inserted_at: '2026-01-01T00:00:00Z',
    messages: [
      { id: 1, parent_id: null, role: 'USER', status: 'FINISHED', inserted_at: '2026-01-01T00:00:00Z',
        fragments: [{ type: 'REQUEST', content: 'Find it' }] },
      { id: 2, parent_id: 1, role: 'ASSISTANT', status: 'FINISHED', inserted_at: '2026-01-01T00:00:01Z',
        fragments: [{ type: 'THINK', content: 'Reasoning', elapsed_secs: 2 },
          { type: 'TOOL_SEARCH', queries: ['release'], results: [{ url: 'https://example.com', title: 'Release' }] },
          { type: 'RESPONSE', content: 'Found it' }] },
    ] }, { createId: () => `import-${++id}`, maxTitleBytes: 80 })
  const session = Session.create(SessionId('imported'), result.events)
  expect(result.title).toBe('Export title')
  expect(result.createdAt).toBe(Date.parse('2026-01-01T00:00:00Z'))
  expect(session.deriveMessages().map(message => message.role)).toEqual(['user', 'assistant', 'tool', 'assistant'])
  expect(JSON.stringify(result.events)).toContain('Reasoning')
  expect(result.events.find(event => event.type === 'tool/call')?.data).toMatchObject({ name: 'web_search' })
  expect(JSON.stringify(result.events)).toContain('Found it')
})
