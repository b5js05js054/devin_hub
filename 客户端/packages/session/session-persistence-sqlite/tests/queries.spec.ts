/** SQL inspection exposes reported usage and tool events without interpreting unrelated payloads. */
import { Context } from '@deepseek-ai/cordis'
import * as SqlitePlugin from '../src/index.ts'
import { oneTurnLog, meta } from '../../session-persistence/tests/contract.ts'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('projects recorded usage including cache tokens into SQL without adding model requests', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sqlite-query-'))
  const ctx = new Context()
  try {
    await ctx.plugin(SqlitePlugin, { root, compression: 'none' })
    const header = meta('sql-usage')
    const handle = await ctx.sessionPersistence.create(header)
    const events = oneTurnLog().map(event => event.type === 'assistant/message' ? { ...event, data: { ...event.data, usage: {
      inputTokens: 12, outputTokens: 7, cacheReadTokens: 3, cacheWriteTokens: 2, reasoningTokens: 4,
    } } } : event)
    await handle.append(events)
    await handle.close()
    const db = new DatabaseSync(join(root, '.sqlite', 'sessions.v4.sqlite'), { readOnly: true })
    try {
      expect(db.prepare('SELECT provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens FROM session_llm_calls WHERE session_id = ?').all(header.id))
        .toEqual([{ provider: 'mock', model: 'mock', input_tokens: 12, output_tokens: 7, cache_read_tokens: 3, cache_write_tokens: 2, reasoning_tokens: 4 }])
    } finally { db.close() }
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})
