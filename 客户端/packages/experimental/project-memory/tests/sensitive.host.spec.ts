import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openMemoryHost } from './harness.ts'

it('rejects unsafe content and citations before storing, approving or echoing them', async () => {
  const { owner, project, root } = await openMemoryHost()
  const workspace = await project('studio')
  const safe = await owner.propose(workspace, 'Use uncoated paper.', 'Print checklist')
  const inputs = ['Authorization: Bearer sample-only', '{"apiKey":"sample-only"}', 'session_token=sample-only',
    '密码：sample-only', 'Cookie: sid=sample-only', 'https://user:sample-only@example.org',
    '-----BEGIN PRIVATE KEY-----', 'maintainer@example.org', 'sk-test-12345678901234567890']
  for (const input of inputs) {
    for (const [text, source, field] of [[input, 'guide', 'text'], ['paper', input, 'source']] as const) {
      const failure = { code: 'project-memory/sensitive', details: { field } }
      await expect(owner.propose(workspace, text, source)).rejects.toMatchObject(failure)
      await expect(owner.correct(workspace, safe.id, safe.revision, text, source)).rejects.toMatchObject(failure)
    }
  }
  await expect(owner.propose(workspace, '  ', 'Guide')).rejects.toMatchObject({ code: 'project-memory/input' })
  await expect(owner.propose(workspace, 'Clean note', ' '.repeat(8))).rejects.toMatchObject({ code: 'project-memory/input' })
  expect(owner.list(workspace)).toEqual([safe])
  const disk = await readFile(join(root, 'project_memory.json'), 'utf8')
  for (const input of inputs) expect(disk).not.toContain(input)
})
