/** Model readers distinguish complete state from unfinished leaf work. */
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it } from 'vitest'
import { composition } from './composition.ts'

it('reads the saved plan and pulls only unfinished leaf tasks in the selected tree', async () => {
  const { ctx, root } = await composition()
  const agent = await ctx.agentLoop.create(SessionId('reader'), {}, { cwd: root })
  let serial = 0
  const call = (name: string, args: object = {}) => ctx.tools.execute({ name, arguments: args, callId: ToolCallId(`reader-${++serial}`), agent, signal: new AbortController().signal })
  await call('timeline_tree', { action: 'start', title: 'Plan' })
  await call('timeline_tasks', { tasks: [{ id: 'done', title: 'Finished', status: 'done' }, { id: 'work', title: 'Remaining', status: 'blocked', note: 'Awaiting files' }] })
  const read = await call('timeline_read')
  expect(read.isError, JSON.stringify(read)).toBe(false)
  const pull = await call('timeline_pull')
  expect(pull.isError, JSON.stringify(pull)).toBe(false)
  const text = pull.content.filter(value => value.type === 'text').map(value => value.text).join('')
  expect(text).toContain('Remaining')
  expect(text).toContain('Awaiting files')
  expect(text).not.toContain('Finished')
})
